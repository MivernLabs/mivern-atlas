# S3 through Active Storage

## Find the seams before editing

1. Read `config/storage.yml`, each environment's `config.active_storage.service`, and the locked `activestorage` and `aws-sdk-s3` versions. Check capability against the installed source. Reproduce any unsupported behavior against the built-in service before adding a custom adapter.
2. List the requirements: private objects, create-only writes, timeouts, failure on missing configuration, size limits, tenant authorization and publication.
3. Mark each requirement as framework configuration or application behavior. Only the second kind needs application code.
4. Check whether development and test use the same storage path as production. If they do not, state the gap or run an S3-compatible local service.

## Do

```yaml
# config/storage.yml. Check the installed versions for option support.
local:
  service: Disk
  root: <%= Rails.root.join("tmp/storage").to_s.to_json %>

<% if Rails.application.config.active_storage.service.to_s == "s3" %>
s3:
  service: S3
  bucket: <%= ENV.fetch("APP_S3_BUCKET").to_json %>
  endpoint: <%= ENV.fetch("APP_S3_ENDPOINT").to_json %>
  region: <%= ENV.fetch("APP_S3_REGION").to_json %>
  access_key_id: <%= ENV.fetch("APP_S3_ACCESS_KEY_ID").to_json %>
  secret_access_key: <%= ENV.fetch("APP_S3_SECRET_ACCESS_KEY").to_json %>
  public: false
  upload:
    if_none_match: "*"   # passed through to PUT for create-only writes
  http_open_timeout: 2
  http_read_timeout: 5
  retry_limit: 0
<% end %>
```

```ruby
# config/environments/production.rb
config.active_storage.service = :s3
```

The S3 block renders only when selected. A missing S3 setting then fails at boot. JSON string quoting preserves YAML-special characters in environment values. If production must reject local storage, add a single narrow guard that fails during boot, and record why the native configuration is insufficient.

The enclosing operation owns tenant authorization, durable reservation reuse, reconciliation after an ambiguous transfer and publication after verifying the object. Transfer through the configured storage service.

Allow normal framework buffering, request tempfiles, bounded in-memory transfer buffering and integrity checksums as transport.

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
blob.open { |file| parse_artifact(file) }  # reads and interprets artifact content
```

Apply the project's content policy to deliberate application staging to a local path and to parsing, unpacking, transforming or executing artifact content. A control plane that treats artifacts as opaque forbids these operations. Check the purpose of each operation before classifying it.

Specify direct upload or server relay in the upload design. Keep the supported transfer path when it meets the contract.

## Custom code that is justified

Active Storage does not provide every artifact semantic. A tenant authorization check, a pending/verified publication state, reconciliation after an ambiguous PUT, or a SHA-256 published checksum are application responsibilities. Keep them as a thin layer over the configured service, and record them:

| Checked facility | Missing semantic | Stays native |
|---|---|---|
| `S3Service#upload` with `upload:` options | Reconciling a PUT whose outcome is unknown | Credentials, endpoint, create-only header, timeouts |

For a bounded download, check how the installed service reads objects with and without a block. If the built-in service exceeds a required cap before your check runs, reproduce that behavior, record why a counted SDK read is needed, and test its error mapping.

## Verification scenarios

Run the scenarios relevant to the change under `agent-workflow`.

- Boot with Disk selected and S3 settings absent. Expect success. Select S3 with a missing credential and expect boot failure. Check that a configured value with YAML punctuation survives parsing. If the project has a production-only storage guard, exercise it separately.
- Upload twice under one key against an S3-compatible service. Expect the create-only write to reject the second upload.
- Exceed the platform upload limit in the server-relay path. Expect rejection before the PUT and no published record.
- Simulate an ambiguous PUT. Expect reconciliation rather than a silent overwrite or a lost record.
- Read back an empty object and an object at the size limit.

Stubbed SDK tests do not prove provider semantics such as `If-None-Match`. Use an S3-compatible test service or an authorized bounded live probe for that evidence. [Active Storage guide](https://guides.rubyonrails.org/active_storage_overview.html), [S3 service source](https://github.com/rails/rails/blob/main/activestorage/lib/active_storage/service/s3_service.rb).
