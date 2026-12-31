# 01: Create a User from the CLI

Status: ready-for-agent
Blocked by: None (can start immediately)
Spec: `.scratch/authentication/spec.md`

**What to build:** An operator creates a User, including the first Administrator, with a CLI command and sees a Temporary Password once.

- [ ] The command takes a username, a name and zero or more Permissions, and prints a generated Temporary Password that meets the password length rules
- [ ] The User is stored with their Permissions; the password is stored only as a salted `scrypt` hash with its parameters
- [ ] The Temporary Password expiry is stored as 24 hours after creation
- [ ] The username follows the spec's format, is stored in lower case and is unique in any letter case
- [ ] `*`, `resource:*` and known Permissions are accepted; an unknown Permission such as `itmes:read` is rejected
- [ ] Invalid input or a taken username gives a readable message and a non-zero exit code, and stores nothing
- [ ] The command uses the same settings as the server and works on a new database
- [ ] No option accepts a password, and the password is never logged
- [ ] Creating a User is logged with action and target
- [ ] Tests call the CLI run function with arguments, an in-memory database and an output stream
- [ ] The README explains how to create the first Administrator
