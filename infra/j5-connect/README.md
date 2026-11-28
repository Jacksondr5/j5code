This directory contains the J5 Connect container image, Compose stack, and local test profile.
The test script exercises live client changes, secret rotation, and upstream account removal.
The optional `J5_CONNECT_CLIENTS` seed creates missing clients. Remove a client's
seed entry before deleting it permanently so the next startup does not recreate it.

The operator guide will land at `docs/j5/user/j5-connect.md` in a follow-up PR.
