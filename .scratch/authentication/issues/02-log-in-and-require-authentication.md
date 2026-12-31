# 02: Log in and require authentication by default

Status: ready-for-agent
Blocked by: 01
Spec: `.scratch/authentication/spec.md`

**What to build:** A User logs in, gets a Session cookie and sees their own data. Everything else is closed without a Session, including endpoints added later.

- [ ] `POST /auth/login` accepts the username in any letter case, returns the User in the spec's response shape and sets the cookie with the attributes in the spec
- [ ] The database stores only the SHA-256 hash of the Session token
- [ ] A User can have several Sessions at the same time
- [ ] An unknown username and a wrong password return the same `401 INVALID_CREDENTIALS`, and a password hash is computed in both cases
- [ ] `GET /me` returns the User's data and never a password hash
- [ ] `GET /health` and login work without a Session; every other path, including an unknown one, returns `401 UNAUTHENTICATED`
- [ ] An unknown path with a Session returns `404 NOT_FOUND`; the existing test for this is updated
- [ ] Every protected route states its list of required Permissions; an empty list means that authentication is enough
- [ ] A missing list is a type error and an error at startup
- [ ] Invalid input and malformed JSON return `400 VALIDATION_ERROR`
- [ ] Successful and failed logins are logged without passwords or tokens, and the `Set-Cookie` header is redacted
- [ ] The README describes login

Enforcing non-empty Permission lists belongs to ticket 06, and Session expiry and logout to ticket 03. Until ticket 06, a route with a non-empty list must deny access, not allow it.
