# 06: List and create Users through the API

Status: ready-for-agent
Blocked by: 04
Spec: `.scratch/authentication/spec.md`
ADR: `docs/adr/0001-users-manage-only-users-they-cover.md`

**What to build:** A User with the right Permissions lists Users and creates new ones, but cannot grant rights that they do not have.

- [ ] A route's required Permissions are enforced: the User must hold all of them, otherwise `403 FORBIDDEN`
- [ ] `*` and `resource:*` grant the matching Permissions, including ones added later
- [ ] Permissions are read from the database on each request
- [ ] `GET /users` needs `users:read` and returns all Users, without pagination, in the spec's response shape
- [ ] `POST /users` needs `users:create` and returns `201` with the User and a Temporary Password
- [ ] The new User can log in with the Temporary Password and must replace it
- [ ] Granting a Permission that the actor does not hold returns `403 FORBIDDEN` and stores nothing
- [ ] Holding all five `users` Permissions separately does not allow granting `users:*`
- [ ] A User can be created without Permissions
- [ ] An unknown Permission returns `400 VALIDATION_ERROR`; a taken username in any letter case returns `409 USERNAME_TAKEN`
- [ ] Creating a User is logged with actor, action and target, without the password
