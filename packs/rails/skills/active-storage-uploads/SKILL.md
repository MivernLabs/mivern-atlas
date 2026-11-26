---
name: active-storage-uploads
description: Configure or change Rails object storage, S3 credentials, upload and download paths, or custom code around Active Storage.
---

# Keep storage native and the domain boundary small

Start from what the installed Active Storage version already provides. Service selection, credentials, endpoint, timeouts and upload options belong in `config/storage.yml` and the per-environment `config.active_storage.service`. Authorization, publication state and reconciliation stay in the application.

Read [s3-configuration.md](references/s3-configuration.md) before adding storage configuration, a storage wrapper, a transfer path or a production guard. Allow normal framework buffering, request tempfiles, bounded in-memory transfer buffering and integrity checksums as transport. Apply the project's content policy to deliberate local staging and to parsing, unpacking or executing artifact content.

Before adding a custom adapter, check the installed gem source and reproduce the unsupported behavior against the built-in service. Record its version, the missing behavior and what stays native. If a finding seems to make a user constraint stricter, quote the user's words and ask before turning it into a blocker or protocol change.
