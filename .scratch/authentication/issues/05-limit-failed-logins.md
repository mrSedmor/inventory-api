# 05: Limit failed logins

Status: ready-for-agent
Blocked by: 02
Spec: `.scratch/authentication/spec.md`

**What to build:** Repeated failed logins are blocked for a while, so that passwords cannot be guessed.

- [ ] After 5 failed attempts for a pair of username and IP address, login for that pair returns `429 TOO_MANY_LOGIN_ATTEMPTS` for 15 minutes, even with the correct password
- [ ] The username is compared in lower case
- [ ] Unknown usernames are limited in the same way, so that the limit does not reveal which Users exist
- [ ] Other usernames and other IP addresses are not affected
- [ ] A successful login clears the count
- [ ] The counter is in process memory and drops old entries
- [ ] `TRUST_PROXY` sets the number of trusted proxies, defaults to 0 and is validated with the other settings
- [ ] With the default, a client cannot change its address with a forwarding header
- [ ] Tests use a fake `Date` and check both sides of the 15-minute limit
- [ ] The README and the example environment file describe `TRUST_PROXY`
