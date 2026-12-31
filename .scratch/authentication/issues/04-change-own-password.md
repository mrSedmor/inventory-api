# 04: Replace a Temporary Password and change own password

Status: ready-for-agent
Blocked by: 02
Spec: `.scratch/authentication/spec.md`

**What to build:** A User replaces a Temporary Password with their own before doing anything else, and can change their password later.

- [ ] `PUT /me/password` needs the current password and returns `204`; a wrong one returns `400 INVALID_CURRENT_PASSWORD`
- [ ] The new password has 12 to 128 characters, no composition rules, is not trimmed, and differs from the current one
- [ ] A change ends all other Sessions of the User and keeps the current one
- [ ] After a change, only the new password works for login, and it does not expire
- [ ] A User with a Temporary Password can only change the password, read `GET /me` and log out; other protected endpoints return `403 PASSWORD_CHANGE_REQUIRED`
- [ ] The restriction applies to new endpoints by default
- [ ] `GET /me` shows whether the password must be changed
- [ ] Login with a Temporary Password fails after 24 hours with the same `401 INVALID_CREDENTIALS` as a wrong password
- [ ] The password change is logged without passwords

Logout itself is built in ticket 03. If it does not exist yet, make sure that the restriction will allow it.
