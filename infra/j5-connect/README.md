This directory contains the J5 Connect container image, Compose stack, and local test profile.
The test script exercises live client changes, secret rotation, and upstream account removal.
The test starts Connect with an empty client list, then uses the CLI to register
a fixture client and to verify that refusing the current secret leaves it working.

The operator guide will land at `docs/j5/user/j5-connect.md` in a follow-up PR.
