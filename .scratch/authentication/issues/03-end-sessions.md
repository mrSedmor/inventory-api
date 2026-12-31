# 03: End Sessions by logout and expiry

Status: ready-for-agent
Blocked by: 02
Spec: `.scratch/authentication/spec.md`

**What to build:** A Session ends when the User logs out, after 30 idle minutes, or 24 hours after login. An old cookie never works again.

- [ ] `POST /auth/logout` returns `204`, deletes the current Session from the database and clears the cookie
- [ ] The old cookie returns `401` after logout, and the User's other Sessions keep working
- [ ] A Session ends 24 hours after login, even with constant activity
- [ ] A Session ends 30 minutes after the last recorded activity
- [ ] Activity is recorded only if at least 5 minutes have passed since the last record; any authenticated request counts
- [ ] Logging in with a valid Session cookie replaces that Session
- [ ] Expired Sessions are deleted at application startup and at each successful login
- [ ] Valid Sessions survive a restart
- [ ] Logout is logged
- [ ] Tests use a fake `Date` and check both sides of the 5-minute, 30-minute and 24-hour limits
