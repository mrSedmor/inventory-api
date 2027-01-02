# 04: Check API responses against the documentation in tests

Status: ready-for-agent
Blocked by: 03
Spec: `.scratch/api-documentation/spec.md`

**What to build:** When a response of the API no longer matches its description, the tests fail and say what differs. This works in every API test, without extra code in the test.

- [ ] A shared test helper wraps the application and compares every response of a described route with its description: status, error code and body
- [ ] An undocumented status, an undocumented error code, and a missing, extra or wrongly typed field each fail the test. Tests of the helper show this
- [ ] The failure names the method, the path, the status and the difference
- [ ] The helper ignores unknown paths and the methods that Express answers by itself, such as `HEAD` and `OPTIONS`. It accepts `500 INTERNAL_ERROR` for every route
- [ ] All tests that send requests to the application build it through the helper, including the CLI tests. Their expectations do not change
- [ ] Differences that the helper finds are fixed in the descriptions, not in the behavior of the API. If one looks like a bug in the API, it is reported and not fixed here
- [ ] Responses are not checked outside tests
- [ ] The README or `CLAUDE.md` tells that new API tests must build the application through the helper
