# Authentication and user management

Status: ready-for-agent

Terms are defined in `GLOSSARY.md`. The Cover rule is explained in ADR-0001.

## Problem Statement

Anyone who can reach the API can use it. The shop cannot limit access to its warehouse staff, cannot tell who did what, and cannot give different Users different rights. Every new endpoint would be open unless its developer remembered to protect it.

## Solution

Users log in with a username and password and get a Session, carried by a cookie. Everything except `GET /health` and login requires authentication, including endpoints added later. Each endpoint also states which Permissions it needs.

There is no public registration. The first Administrator is created with a CLI command. After that, Users with the right Permissions manage other Users through the API, but only those they Cover. New Users, and Users who forgot their password, get a Temporary Password that they must replace.

## User Stories

### Logging in and Sessions

1. As a User, I want to log in with my username and password, so that I can use the API.
2. As a User, I want my username to work in any letter case, so that a capital letter does not stop me.
3. As a User, I want to stay logged in while I work, so that I do not enter my password for every request.
4. As a User, I want to be logged in on several devices at once, so that I can use a computer and a tablet.
5. As a User, I want logout to end only my current Session, so that my other devices keep working.
6. As a User, I want an old cookie to stop working after logout, so that nobody can reuse it.
7. As a User, I want an idle Session to end after 30 minutes, so that an unattended device does not stay open.
8. As a shop owner, I want every Session to end 24 hours after login, so that a stolen cookie has a limited life.
9. As a User, I want my Session to survive an application restart, so that maintenance does not log me out.
10. As a User, I want to see my own name, username and Permissions, so that I know who I am logged in as and what I can do.
11. As a User who enters wrong credentials, I want a clear error, so that I know the login failed.
12. As a shop owner, I want login errors to reveal nothing about which Users exist, so that attackers cannot collect usernames.
13. As a shop owner, I want repeated failed logins to be blocked for a while, so that passwords cannot be guessed.

### Passwords

14. As a User, I want to change my own password, so that I can keep it safe.
15. As a User, I want a password change to require my current password, so that somebody at my unlocked device cannot take over my account.
16. As a User, I want a password change to end my other Sessions, so that anyone who knew the old password loses access.
17. As a User who forgot my password, I want a colleague to reset it, so that I can work again.
18. As a User with a Temporary Password, I want to be told that I must replace it, so that I know why other requests fail.
19. As a User, I want to choose my own password after a reset, so that my colleague does not know it.
20. As a shop owner, I want a Temporary Password to expire after 24 hours, so that a forgotten note does not stay usable.
21. As a User, I want to use a long passphrase without forced digits or symbols, so that I can remember it.

### Managing Users

22. As a User with `users:read`, I want to list all Users with their Permissions and state, so that I can see who has access.
23. As a User with `users:create`, I want to create a User with chosen Permissions, so that a new employee can start work.
24. As a User with `users:create`, I want to receive a Temporary Password once, so that I can hand it over.
25. As a User with `users:update-permissions`, I want to replace a User's Permissions, so that their access matches their work.
26. As a User whose Permissions changed, I want the change to apply from my next request, so that I do not need to log in again.
27. As a User with `users:set-active`, I want to deactivate a User, so that a former employee loses access at once.
28. As a User with `users:set-active`, I want to activate a Deactivated User, so that a returning employee can work again.
29. As a User with `users:reset-password`, I want to reset another User's password, so that I can help them when they forget it.
30. As a User who manages Users, I want a misspelled Permission to be rejected, so that nobody silently lacks access.
31. As a shop owner, I want Users to grant only Permissions they hold, so that nobody can raise their own rights.
32. As a shop owner, I want Users to manage only those they Cover, so that nobody can take over an Administrator's account.
33. As an Administrator, I want to manage other Administrators, so that we can help each other.
34. As an Administrator, I want `*` to include Permissions added later, so that I do not need updates after each release.
35. As a shop owner, I want the last active Administrator to be protected, so that the system always has somebody who can manage it.
36. As a shop owner, I want Users to be kept forever, so that later records can refer to them.

### Operating and developing

37. As an operator, I want to create the first Administrator from the CLI, so that a new installation can be used.
38. As an operator, I want to reset any password from the CLI, so that I can recover when the only Administrator forgets theirs.
39. As an operator, I want logins and changes to Users in the log, so that I can investigate incidents.
40. As an operator, I want passwords and Session tokens never to be logged, so that the log is safe to read.
41. As an operator, I want expired Sessions to be removed automatically, so that the database does not grow forever.
42. As an operator, I want to say that the API runs behind a proxy, so that the login limit uses real client addresses.
43. As a monitoring system, I want `GET /health` without authentication, so that I can check the server.
44. As a developer, I want new endpoints to require authentication by default, so that I cannot expose one by mistake.
45. As a developer, I want an error when I forget to state an endpoint's Permissions, so that I notice before release.

## Implementation Decisions

### Access control

- One global authentication check runs before all routes except `GET /health` and `POST /auth/login`. Without a valid Session, unknown paths return `401`; with one they return `404`.
- Every protected route is registered with a list of required Permissions. The User must hold all of them. An empty list means that authentication is enough.
- Omitting the list is a type error, and also an error at startup, because Node.js runs the code without type checking.
- Permissions are read from the database on each request.

### Permissions

- Format: `resource:action`. Wildcards: `*` (everything) and `resource:*` (every action on a resource). Both include Permissions added later. There are no other wildcard forms and no deny rules.
- Known Permissions are listed in code: `users:read`, `users:create`, `users:update-permissions`, `users:set-active`, `users:reset-password`. The API and CLI reject any value that is not a known Permission or a wildcard over a known resource.
- A User may have no Permissions.
- Cover respects future Permissions: holding all five `users` Permissions separately does not Cover `users:*`.
- The Cover rule applies to creating a User, changing Permissions (old and new set), activating, deactivating and resetting a password.
- The last active User who holds `*` cannot be deactivated or lose `*`. This check, the Cover check and the write happen in one transaction.
- Users may change their own Permissions or deactivate themselves within these rules. They cannot use the reset endpoint on themselves.

### Sessions

- A Session is valid for at most 24 hours after login and at most 30 minutes after the last recorded activity.
- Any authenticated request counts as activity. It is recorded only if at least 5 minutes have passed since the last record. A Session can therefore end 25 to 30 minutes after the real last activity. This is accepted.
- The token is 32 random bytes. The database stores only its SHA-256 hash.
- The cookie is `__Host-session` with `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/` and a 24-hour maximum age. `Secure` is always on.
- The browser client is on the same site as the API, behind an HTTPS proxy. There is no CORS support and no CSRF token. Request bodies are accepted only as JSON.
- Logout deletes the Session from the database and clears the cookie.
- Logging in with a valid Session cookie replaces that Session.
- Expired Sessions are deleted at application startup and at each successful login. Valid Sessions survive a restart.
- Deactivation and password reset delete all Sessions of the User. A User's own password change deletes all their Sessions except the current one.

### Passwords

- Length is 12 to 128 characters, with no composition rules. Passwords are not trimmed or changed.
- Passwords are hashed with the asynchronous `scrypt` built into Node.js, with a random salt. The parameters are stored with the hash.
- A password change needs the current password, and the new one must differ from it.
- A Temporary Password is generated by the system with a cryptographic random source, returned once and never stored in plain text. It can be used to log in for 24 hours.
- A User with a Temporary Password can only change the password, read their own data and log out. Other protected endpoints return `403 PASSWORD_CHANGE_REQUIRED`.
- Resetting the password of a Deactivated User does not activate them. Activation restores access with the existing password; old Sessions do not return.

### Login protection

- Unknown username, wrong password, Deactivated User and expired Temporary Password all return the same `401`. A password hash is computed in every case, so that response time does not reveal the reason.
- After 5 failed attempts for a pair of username and IP address, login for that pair returns `429` for 15 minutes, even with the correct password. A successful login clears the count.
- The counter lives in process memory, drops old entries, and resets on restart.
- A new optional setting, `TRUST_PROXY`, gives the number of trusted proxies. The default is 0.

### Data model

- **Users**: integer id, username, name, password hash, Temporary Password expiry (empty for a normal password), active flag, creation time.
- **User Permissions**: one row per User and Permission.
- **Sessions**: token hash, User, creation time, last recorded activity.
- Usernames have 3 to 32 characters: Latin letters, digits, `.`, `_`, `-`. They are stored in lower case, are unique, and cannot be changed.
- Name is required and is only for display.

### API contract

| Endpoint | Access | Success |
| --- | --- | --- |
| `POST /auth/login` | public | `200`, own User |
| `POST /auth/logout` | `[]` | `204` |
| `GET /me` | `[]` | `200`, own User |
| `PUT /me/password` | `[]` | `204` |
| `GET /users` | `users:read` | `200`, all Users |
| `POST /users` | `users:create` | `201`, User and Temporary Password |
| `PUT /users/:id/permissions` | `users:update-permissions` | `200`, User |
| `POST /users/:id/deactivate` | `users:set-active` | `200`, User |
| `POST /users/:id/activate` | `users:set-active` | `200`, User |
| `POST /users/:id/reset-password` | `users:reset-password` | `200`, Temporary Password |

- A User in a response has id, username, name, active state, Permissions and whether the password must be changed. It never has a password hash.
- `GET /users` has no pagination.
- Activating an active User and deactivating a Deactivated User succeed without a change.
- Errors use the existing shared format. New codes:

| Status | Code | When |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Invalid input or malformed JSON |
| `400` | `INVALID_CURRENT_PASSWORD` | Wrong current password in a password change |
| `401` | `UNAUTHENTICATED` | No valid Session |
| `401` | `INVALID_CREDENTIALS` | Failed login |
| `403` | `FORBIDDEN` | Missing Permission, Cover rule, or reset of own password |
| `403` | `PASSWORD_CHANGE_REQUIRED` | Temporary Password not replaced yet |
| `404` | `NOT_FOUND` | Unknown path or User |
| `409` | `USERNAME_TAKEN` | Username already exists |
| `409` | `LAST_ADMINISTRATOR` | The last active Administrator would be lost |
| `429` | `TOO_MANY_LOGIN_ATTEMPTS` | Login limit reached |

### CLI

- Two commands: create a User with a username, a name and Permissions; and reset a User's password by username.
- Both print a Temporary Password once. Passwords are never passed as arguments.
- The CLI uses the same settings and validation as the server, but does not apply the Cover rule.
- An error gives a readable message and a non-zero exit code.

### Logging

- Successful and failed logins, logouts, and all changes to Users go to the existing log with the actor, action and target. There is no audit table.
- The `Set-Cookie` response header must be redacted, as request cookies already are.

### Dependencies and documentation

- No new packages are needed.
- Update the README and the example environment file with the setup of the first Administrator, the CLI commands and `TRUST_PROXY`.

## Testing Decisions

- Tests check external behavior: requests, responses, cookies and CLI output. Internal functions such as wildcard matching or hashing get no tests of their own.
- **HTTP seam (existing)**: build the app with an in-memory database and a silent logger, and send requests with `supertest`, as the health and app tests do. Almost all behavior is tested here.
- **CLI seam (new)**: call the CLI's run function with arguments, an in-memory database and an output stream. Then log in over HTTP with the printed Temporary Password. No child process is started.
- Time is controlled with a fake `Date` in Vitest, without a clock parameter.
- Tests send the cookie header explicitly, because the test agent uses HTTP and does not return `Secure` cookies.
- Two exceptions go below these seams: a route without a Permission list is registered directly, and the sessions table is read to check token hashing and removal of expired Sessions.
- The existing test that expects `404` for an unknown path without authentication must change: `401` without a Session, `404` with one.
- Cover the boundaries: just before and after 30 minutes, 24 hours, the 5-minute activity interval, and the 15-minute login block.

## Out of Scope

- Public registration.
- Self-service password recovery by email or SMS.
- Roles. They can be added when groups of Users share the same Permissions.
- Editing a name or username, and deleting Users.
- An audit table.
- Listing or ending individual Sessions.
- Multi-factor authentication, API tokens and clients on other sites.
- Inventory features.

## Further Notes

- `SameSite=Strict` assumes that other subdomains of the same site are trusted.
- `Secure` cookies over local HTTP may not work in Safari.
