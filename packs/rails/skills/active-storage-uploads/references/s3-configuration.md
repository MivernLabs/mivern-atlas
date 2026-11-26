# S3 through Active Storage

## Find the seams before editing

1. Read `config/storage.yml`, each environment's `config.active_storage.service`, and the locked `activestorage` and `aws-sdk-s3` versions. Answer "does Active Storage do this?" from that source, not memory.
2. List the requirements: private objects, create-only writes, timeouts, failure on missing configuration, size limits, tenant authorization and publication.
3. Mark each requirement as framework configuration or application behavior. Only the second kind needs application code.
4. Check whether development and test use the same storage path as production. If they do not, state the gap or run an S3-compatible local service.

## Do

```yaml
# config/storage.yml — the framework reads these options and passes them to the S3 client
local:
  service: Disk
  root: <%= Rails.root.join("tmp/storage") %>

s3:
  service: S3
  bucket: <%= ENV.fetch("APP_S3_BUCKET") %>
  endpoint: <%= ENV.fetch("APP_S3_ENDPOINT") %>
  region: <%= ENV.fetch("APP_S3_REGION") %>
  access_key_id: <%= ENV.fetch("APP_S3_ACCESS_KEY_ID") %>
  secret_access_key: <%= ENV.fetch("APP_S3_SECRET_ACCESS_KEY") %>
  public: false
  upload:
    if_none_match: "*"   # passed through to PUT for create-only writes
  http_open_timeout: 2
  http_read_timeout: 5
  retry_limit: 0
```

```ruby
# config/environments/production.rb
config.active_storage.service = :s3
```

`ENV.fetch` already fails at boot when a value is missing. If production must reject local storage, add a single narrow guard that fails during boot, and record why the native configuration is insufficient.

Domain code builds on the configured service and keeps its own responsibilities:

```ruby
class ArtifactUpload
  def call(account:, io:, byte_size:, checksum:)
    authorize!(account)
    raise TooLarge if byte_size > LIMIT

    blob = ActiveStorage::Blob.create_before_direct_upload!(
      filename: "artifact", byte_size:, checksum:, content_type: "application/octet-stream",
    )
    Artifact.create!(account:, blob:, state: :pending)   # durable reservation before I/O
    blob.service.upload(blob.key, io, checksum: blob.checksum) # bytes go straight to the configured service
    publish(blob)                                        # app-owned state change
  end
end
```

These operations are **permitted**: normal Puma and Rack request buffering, Puma's request tempfile, bounded in-memory buffering of bytes being moved, and computing a checksum for transfer or integrity.

## Avoid

```ruby
# A parallel configuration system: two sources of truth, and tests boot differently from production
class StorageConfiguration
  def self.from_env = { bucket: ENV["S3_BUCKET"], ... }.tap { |c| validate!(c) }
end
ActiveStorage::Service::Registry.prepend(RebuildFromStorageConfiguration)
```

```ruby
# Deliberate local staging and content processing
path = Rails.root.join("tmp", upload.original_filename)
File.binwrite(path, upload.read)          # staged to an application-controlled path
Zip::File.open(path) { |zip| ... }        # unpacked
blob.open { |file| system("scan", file.path) } # Blob#open writes a tempfile; system() executes on it
```

These operations are **forbidden** in a control plane that treats artifacts as opaque: saving or extracting an artifact to a path the application controls before uploading it, and parsing, unpacking, transforming or executing its content.

Do not redesign the upload protocol to avoid permitted buffering. Treat Puma tempfiles as transport, not as a release blocker.

## Custom code that is justified

Active Storage does not provide every artifact semantic. A tenant authorization check, a pending/verified publication state, reconciliation after an ambiguous PUT, or a SHA-256 published checksum are application responsibilities. Keep them as a thin layer over the configured service, and record them:

| Checked facility | Missing semantic | Stays native |
|---|---|---|
| `S3Service#upload` with `upload:` options | Reconciling a PUT whose outcome is unknown | Credentials, endpoint, create-only header, timeouts |

A bounded download is a judgment call. Without a block, `download` reads the whole object. The block form issues ranged reads that can exceed a small cap before your check runs. A counted SDK read is defensible, but record why and test its error mapping.

## Verification scenarios

- Boot production configuration with a missing credential and with a local service selected. Expect a boot failure before any storage call.
- Upload twice under one key against an S3-compatible service. Expect the create-only write to reject the second upload.
- Exceed the size limit. Expect rejection before the PUT and no published record.
- Simulate an ambiguous PUT. Expect reconciliation rather than a silent overwrite or a lost record.
- Read back an empty object and an object at the size limit.

Stubbed SDK tests do not prove provider semantics such as `If-None-Match`. Use a bounded live probe or an S3-compatible service for that evidence. [Active Storage guide](https://guides.rubyonrails.org/active_storage_overview.html), [S3 service source](https://github.com/rails/rails/blob/main/activestorage/lib/active_storage/service/s3_service.rb).
