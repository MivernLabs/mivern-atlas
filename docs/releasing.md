# Release Atlas

1. Bump the version in the root `package.json`. Add a matching `## [<version>]` section to `CHANGELOG.md` and merge both changes into `main`.
2. In GitHub Actions, open **Release**, select **Run workflow**, and choose `main`. A manual run runs CI, builds and smoke-tests the binaries, and packs the npm packages. Use `bun run release:check` to test both npm launcher names on a local machine.
3. Tag the merged commit with `v<version>` and push the tag. For example, after updating your local `main` and verifying its HEAD:

   ```sh
   git tag v0.2.0
   git push origin v0.2.0
   ```

4. Watch the **Release** workflow. It publishes the platform packages before `@mivernlabs/atlas`, then creates the GitHub Release with the binaries, checksums and changelog notes. If a publish job fails partway through, rerun the failed jobs to reuse the same tarballs.

GitHub Packages requires registry authentication for installation. Configure `@mivernlabs:registry=https://npm.pkg.github.com` and use a token with read access to the packages.
