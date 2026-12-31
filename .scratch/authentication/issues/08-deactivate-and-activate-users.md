# 08: Deactivate and activate Users

Status: ready-for-agent
Blocked by: 07
Spec: `.scratch/authentication/spec.md`
ADR: `docs/adr/0001-users-manage-only-users-they-cover.md`

**What to build:** A former employee loses access at once, and a returning employee can get it back.

- [ ] `POST /users/:id/deactivate` and `POST /users/:id/activate` need `users:set-active` and return the User
- [ ] The actor must Cover the target, otherwise `403 FORBIDDEN`
- [ ] Deactivation deletes all Sessions of the User, and their cookies return `401`
- [ ] A Deactivated User's login returns the same `401 INVALID_CREDENTIALS` as a wrong password, and a password hash is still computed
- [ ] Activation restores access with the existing password; old Sessions do not return
- [ ] Repeating either action succeeds without a change
- [ ] Deactivating the last active User who holds `*` returns `409 LAST_ADMINISTRATOR`, also for oneself
- [ ] A Deactivated User does not count as an active Administrator, also when Permissions are changed
- [ ] The checks and the write happen in one transaction
- [ ] An unknown User returns `404 NOT_FOUND`
- [ ] `GET /users` shows the active state
- [ ] Both actions are logged with actor, action and target
