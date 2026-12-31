# 07: Change a User's Permissions

Status: ready-for-agent
Blocked by: 06
Spec: `.scratch/authentication/spec.md`
ADR: `docs/adr/0001-users-manage-only-users-they-cover.md`

**What to build:** A User with the right Permission replaces the Permissions of a User they Cover. The system never loses its last active Administrator.

- [ ] `PUT /users/:id/permissions` needs `users:update-permissions`, replaces the whole set and returns the User
- [ ] The actor must cover both the old and the new set, otherwise `403 FORBIDDEN`
- [ ] Two Administrators can change each other's Permissions
- [ ] Users can reduce their own Permissions but cannot add any that they do not hold
- [ ] The change applies from the target's next request, without a new login
- [ ] Removing `*` from the last active User who holds it returns `409 LAST_ADMINISTRATOR`
- [ ] The checks and the write happen in one transaction
- [ ] An unknown User returns `404 NOT_FOUND`; an unknown Permission returns `400 VALIDATION_ERROR`
- [ ] The change is logged with actor, action and target
