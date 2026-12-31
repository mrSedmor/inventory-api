# 10: Reject a request whose Session ends while it runs

Status: ready-for-agent
Blocked by: 09
Spec: `.scratch/authentication/spec.md`
ADR: `docs/adr/0001-users-manage-only-users-they-cover.md`

**Problem:** A password reset ends all Sessions of a User, but a request of theirs that has already passed authentication still completes. If an actor's password is reset while their own request hashes a password or waits for its body, they can still create a User, change Permissions, or receive another User's Temporary Password. Whoever knew the actor's old password can use this to keep access. The transactions check only that the actor is active and Covers the target. The window is short: one password hash or the time to send the body.

**What to build:** An action on Users takes effect only if the actor's Session still exists when the change is written.

- [ ] `POST /users`, `PUT /users/:id/permissions` and `POST /users/:id/reset-password` return `401 UNAUTHENTICATED` if the actor's Session was deleted after the request was authenticated
- [ ] Such a request changes nothing, returns no Temporary Password and is not logged as a successful action
- [ ] This also applies if the actor has already logged in again: the new Session does not make the old request valid
- [ ] The Session check and the write happen in one transaction
- [ ] An actor who is deactivated during the request still gets `401 UNAUTHENTICATED`
- [ ] The CLI has no Session and works as before
- [ ] Tests end the actor's Session during the hashing and before the body is read, like the existing tests for an actor who is deactivated during a request

`POST /users/:id/activate` and `POST /users/:id/deactivate` have no such window now: nothing asynchronous runs between authentication and the write. `PUT /me/password` already fails after a reset, because the stored hash has changed.
