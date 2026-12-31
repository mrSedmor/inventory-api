# 09: Reset a forgotten password

Status: ready-for-agent
Blocked by: 06
Spec: `.scratch/authentication/spec.md`
ADR: `docs/adr/0001-users-manage-only-users-they-cover.md`

**What to build:** A colleague with the right Permission, or an operator with the CLI, gives a User a new Temporary Password.

- [ ] `POST /users/:id/reset-password` needs `users:reset-password` and returns a Temporary Password once
- [ ] The actor must Cover the target, otherwise `403 FORBIDDEN`; Administrators can reset each other's passwords
- [ ] Resetting one's own password through this endpoint returns `403 FORBIDDEN`, also for an Administrator
- [ ] A CLI command resets a password by username, in any letter case, without the Cover rule, also for the only Administrator
- [ ] A reset ends all Sessions of the target, and the old password stops working
- [ ] The target can log in with the Temporary Password for 24 hours and must replace it
- [ ] Resetting the password of a Deactivated User does not activate them
- [ ] An unknown User returns `404 NOT_FOUND` from the API, and a readable message and a non-zero exit code from the CLI
- [ ] Resets are logged with actor, action and target, without the password
- [ ] The README describes the CLI command and recovery of the only Administrator

If ticket 08 is not done yet, set the active flag directly in the test for a Deactivated User.
