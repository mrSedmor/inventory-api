import { createHash, scrypt } from "node:crypto";
import request from "supertest";
import { expect, onTestFinished, test, vi } from "vitest";
import { createCheckedApp } from "../../checked-app.ts";
import { openDatabase } from "../../db/database.ts";
import { sessions } from "../../db/schema.ts";
import { createLogger } from "../../logger.ts";
import { createUser } from "../users/users.ts";

// Keeps the real functions, but lets a test count the calls of `scrypt`.
vi.mock("node:crypto", { spy: true });

async function createTestApp({ trustProxy }: { trustProxy?: number } = {}) {
	const db = openDatabase(":memory:");
	onTestFinished(() => {
		db.$client.close();
	});
	const logLines: string[] = [];
	const logger = createLogger("trace", {
		write: (line) => logLines.push(line),
	});
	const app = createCheckedApp({ db, logger, trustProxy });
	const { temporaryPassword: password } = await createUser(db, {
		username: "anna",
		name: "Anna Smith",
		permissions: ["users:read", "users:create"],
	});

	function logIn(username = "anna", loginPassword = password) {
		return request(app)
			.post("/auth/login")
			.send({ username, password: loginPassword });
	}

	/** Starts the application again with the same database. */
	function restart() {
		return createCheckedApp({ db, logger });
	}

	return { app, db, logIn, logLines, password, restart };
}

/** Returns the value for the `Cookie` request header. */
function readSessionCookie(response: request.Response) {
	return response.get("Set-Cookie")?.[0]?.split(";")[0] ?? "";
}

const LOGIN_TIME = Date.parse("2026-01-01T08:00:00Z");
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** Fakes `Date` and returns a function that moves it to a time after `LOGIN_TIME`. */
function fakeDate() {
	vi.useFakeTimers({ toFake: ["Date"], now: LOGIN_TIME });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	return (sinceLogin: number) => vi.setSystemTime(LOGIN_TIME + sinceLogin);
}

const anna = {
	id: 1,
	username: "anna",
	name: "Anna Smith",
	active: true,
	permissions: ["users:create", "users:read"],
	mustChangePassword: true,
};

test("login returns the User and a Session cookie that gives access to GET /me", async () => {
	const { app, logIn } = await createTestApp();

	const login = await logIn();

	expect(login.status).toBe(200);
	expect(login.body).toEqual(anna);
	const me = await request(app)
		.get("/me")
		.set("Cookie", `theme=dark; ${readSessionCookie(login)}; lang=en`);
	expect(me.status).toBe(200);
	expect(me.body).toEqual(anna);
});

test("login accepts the username in any letter case", async () => {
	const { logIn } = await createTestApp();

	const response = await logIn("ANNA");

	expect(response.status).toBe(200);
	expect(response.body).toEqual(anna);
});

test("the Session cookie has the attributes that protect it", async () => {
	const { logIn } = await createTestApp();

	const response = await logIn();

	const cookies = response.get("Set-Cookie") ?? [];
	expect(cookies).toHaveLength(1);
	const [cookie = "", ...attributes] = (cookies[0] ?? "").split("; ");
	// 32 bytes take 43 characters in base64url.
	expect(cookie).toMatch(/^__Host-session=[\w-]{43}$/);
	expect(
		attributes.filter((attribute) => !attribute.startsWith("Expires=")).sort(),
	).toEqual([
		"HttpOnly",
		"Max-Age=86400",
		"Path=/",
		"SameSite=Strict",
		"Secure",
	]);
});

// The storage of the token is not visible in any response.
test("the database stores only the SHA-256 hash of the Session token", async () => {
	const { db, logIn } = await createTestApp();

	const token = readSessionCookie(await logIn()).split("=")[1] ?? "";

	const stored = db.select().from(sessions).all();
	expect(stored).toHaveLength(1);
	expect(stored[0]?.tokenHash).toBe(
		createHash("sha256").update(token).digest("hex"),
	);
	expect(JSON.stringify(stored)).not.toContain(token);
});

test("a User can have several Sessions at the same time", async () => {
	const { app, logIn } = await createTestApp();

	const computer = readSessionCookie(await logIn());
	const tablet = readSessionCookie(await logIn());

	expect(tablet).not.toBe(computer);
	for (const cookie of [computer, tablet]) {
		const response = await request(app).get("/me").set("Cookie", cookie);
		expect(response.status).toBe(200);
	}
});

test("an unknown username and a wrong password fail in the same way and take one password hash each", async () => {
	const { logIn } = await createTestApp();

	vi.mocked(scrypt).mockClear();
	const unknownUsername = await logIn("boris");
	const unknownUsernameHashes = vi
		.mocked(scrypt)
		.mock.calls.map(([, , keyLength, options]) => ({ keyLength, options }));
	vi.mocked(scrypt).mockClear();
	const wrongPassword = await logIn("anna", "wrong password");
	const wrongPasswordHashes = vi
		.mocked(scrypt)
		.mock.calls.map(([, , keyLength, options]) => ({ keyLength, options }));

	for (const response of [unknownUsername, wrongPassword]) {
		expect(response.status).toBe(401);
		expect(response.body).toEqual({
			error: {
				code: "INVALID_CREDENTIALS",
				message: "Wrong username or password",
			},
		});
		expect(response.get("Set-Cookie")).toBeUndefined();
	}
	expect(wrongPasswordHashes).toHaveLength(1);
	expect(unknownUsernameHashes).toEqual(wrongPasswordHashes);
});

test.each([
	["a missing password", "application/json", '{"username":"anna"}'],
	["a missing username", "application/json", '{"password":"my-secret"}'],
	[
		"a password that is not a string",
		"application/json",
		'{"username":"anna","password":123456789012}',
	],
	["an array", "application/json", "[]"],
	["an empty body", "application/json", ""],
	[
		"malformed JSON",
		"application/json",
		'{"username":"anna","password":"my-secret"',
	],
	[
		"a body that is too large",
		"application/json",
		`{"username":"anna","password":"${"a".repeat(200_000)}"}`,
	],
	[
		"a body that is not JSON",
		"application/x-www-form-urlencoded",
		"username=anna&password=my-secret",
	],
])("login rejects %s", async (_case, contentType, body) => {
	const { app, logLines } = await createTestApp();

	const response = await request(app)
		.post("/auth/login")
		.set("Content-Type", contentType)
		.send(body);

	expect(response.status).toBe(400);
	expect(response.body).toEqual({
		error: { code: "VALIDATION_ERROR", message: expect.any(String) },
	});
	expect(response.text).not.toContain("my-secret");
	expect(logLines.join()).not.toContain("my-secret");
});

test("successful and failed logins are logged without passwords or tokens", async () => {
	const { logIn, logLines, password } = await createTestApp();
	function readLoginEntries() {
		return logLines
			.splice(0)
			.map((line) => JSON.parse(line))
			.filter(({ action }) => action !== undefined);
	}

	const login = await logIn("Anna");
	const log = logLines.join();
	expect(readLoginEntries()).toMatchObject([
		{
			level: 30,
			actor: { id: 1, username: "anna" },
			action: "auth.login",
			outcome: "success",
		},
	]);
	expect(log).toContain("set-cookie");
	expect(log).not.toContain(password);
	expect(log).not.toContain(readSessionCookie(login).split("=")[1]);

	await logIn("anna", "wrong-password");
	// People sometimes type their password in the username field.
	await logIn("typed-password", "wrong-password");
	const failureLog = logLines.join();
	expect(readLoginEntries()).toMatchObject([
		{
			level: 40,
			action: "auth.login",
			outcome: "failure",
			reason: "wrong password",
			target: { id: 1, username: "anna" },
		},
		{
			level: 40,
			action: "auth.login",
			outcome: "failure",
			reason: "unknown username",
		},
	]);
	expect(failureLog).not.toContain("wrong-password");
	expect(failureLog).not.toContain("typed-password");
});

test("logout ends the current Session, clears the cookie and keeps the User's other Sessions", async () => {
	const { app, db, logIn } = await createTestApp();
	const computer = readSessionCookie(await logIn());
	const tablet = readSessionCookie(await logIn());

	const logout = await request(app)
		.post("/auth/logout")
		.set("Cookie", computer);

	expect(logout.status).toBe(204);
	const cookies = logout.get("Set-Cookie") ?? [];
	expect(cookies).toHaveLength(1);
	// Browsers ignore a `__Host-` cookie without `Secure` and `Path=/`, even one that clears it.
	expect(cookies[0]?.split("; ").sort()).toEqual([
		"Expires=Thu, 01 Jan 1970 00:00:00 GMT",
		"HttpOnly",
		"Path=/",
		"SameSite=Strict",
		"Secure",
		"__Host-session=",
	]);
	const oldCookie = await request(app).get("/me").set("Cookie", computer);
	expect(oldCookie.status).toBe(401);
	const otherSession = await request(app).get("/me").set("Cookie", tablet);
	expect(otherSession.status).toBe(200);
	expect(db.select().from(sessions).all()).toHaveLength(1);
});

test("logout is logged without the token", async () => {
	const { app, logIn, logLines } = await createTestApp();
	const cookie = readSessionCookie(await logIn());
	logLines.length = 0;

	await request(app).post("/auth/logout").set("Cookie", cookie);

	const entries = logLines
		.map((line) => JSON.parse(line))
		.filter(({ action }) => action !== undefined);
	expect(entries).toMatchObject([
		{
			level: 30,
			actor: { id: 1, username: "anna" },
			action: "auth.logout",
			outcome: "success",
		},
	]);
	expect(logLines.join()).not.toContain(cookie.split("=")[1]);
});

test("a Session ends 30 minutes after the last activity", async () => {
	const setTime = fakeDate();
	const { app, logIn } = await createTestApp();
	const computer = readSessionCookie(await logIn());
	const tablet = readSessionCookie(await logIn());

	setTime(30 * MINUTE - 1);
	const before = await request(app).get("/me").set("Cookie", computer);
	setTime(30 * MINUTE);
	const after = await request(app).get("/me").set("Cookie", tablet);

	expect(before.status).toBe(200);
	expect(after.status).toBe(401);
});

test("activity less than 5 minutes after the last record does not extend the Session", async () => {
	const setTime = fakeDate();
	const { app, logIn } = await createTestApp();
	const cookie = readSessionCookie(await logIn());

	setTime(5 * MINUTE - 1);
	const activity = await request(app).get("/me").set("Cookie", cookie);
	setTime(30 * MINUTE);
	const response = await request(app).get("/me").set("Cookie", cookie);

	expect(activity.status).toBe(200);
	expect(response.status).toBe(401);
});

test.each([
	["/me", 200],
	["/no-such-path", 404],
])(
	"activity on %s 5 minutes after the last record extends the Session",
	async (path, status) => {
		const setTime = fakeDate();
		const { app, logIn } = await createTestApp();
		const computer = readSessionCookie(await logIn());
		const tablet = readSessionCookie(await logIn());

		setTime(5 * MINUTE);
		for (const cookie of [computer, tablet]) {
			const activity = await request(app).get(path).set("Cookie", cookie);
			expect(activity.status).toBe(status);
		}

		setTime(35 * MINUTE - 1);
		const before = await request(app).get("/me").set("Cookie", computer);
		expect(before.status).toBe(200);
		setTime(35 * MINUTE);
		const after = await request(app).get("/me").set("Cookie", tablet);
		expect(after.status).toBe(401);
	},
);

test("a Session ends 24 hours after login, even with constant activity", async () => {
	const setTime = fakeDate();
	const { app, logIn } = await createTestApp();
	const cookie = readSessionCookie(await logIn());

	async function requestAt(sinceLogin: number) {
		setTime(sinceLogin);
		return (await request(app).get("/me").set("Cookie", cookie)).status;
	}
	for (let time = 20 * MINUTE; time < 24 * HOUR; time += 20 * MINUTE) {
		expect(await requestAt(time)).toBe(200);
	}

	expect(await requestAt(24 * HOUR - 1)).toBe(200);
	expect(await requestAt(24 * HOUR)).toBe(401);
});

test("login with a valid Session cookie replaces only that Session", async () => {
	const { app, logIn } = await createTestApp();
	const computer = readSessionCookie(await logIn());
	const tablet = readSessionCookie(await logIn());

	const failedLogin = await logIn("anna", "wrong password").set(
		"Cookie",
		computer,
	);
	expect(failedLogin.status).toBe(401);
	const afterFailure = await request(app).get("/me").set("Cookie", computer);
	expect(afterFailure.status).toBe(200);

	const replacement = readSessionCookie(await logIn().set("Cookie", computer));

	for (const [cookie, status] of [
		[computer, 401],
		[replacement, 200],
		[tablet, 200],
	] as const) {
		const response = await request(app).get("/me").set("Cookie", cookie);
		expect(response.status).toBe(status);
	}
});

// Expired Sessions give no access either way, so only the table shows that they are gone.
test.each(["startup", "login"])(
	"%s deletes expired Sessions and keeps valid ones",
	async (event) => {
		fakeDate();
		const { db, logIn, restart } = await createTestApp();
		function insertSession(tokenHash: string, age: number, idleTime: number) {
			const now = Date.now();
			db.insert(sessions)
				.values({
					tokenHash,
					userId: 1,
					createdAt: new Date(now - age),
					lastActivityAt: new Date(now - idleTime),
				})
				.run();
		}
		insertSession("too old", 24 * HOUR, MINUTE);
		insertSession("almost too old", 24 * HOUR - 1, MINUTE);
		insertSession("too idle", HOUR, 30 * MINUTE);
		insertSession("almost too idle", HOUR, 30 * MINUTE - 1);

		if (event === "startup") {
			restart();
		} else {
			expect((await logIn()).status).toBe(200);
		}

		const stored = db
			.select()
			.from(sessions)
			.all()
			.map(({ tokenHash }) => tokenHash);
		expect(stored).toEqual(
			expect.arrayContaining(["almost too old", "almost too idle"]),
		);
		expect(stored).not.toContain("too old");
		expect(stored).not.toContain("too idle");
	},
);

test("a valid Session survives a restart", async () => {
	const { logIn, restart } = await createTestApp();
	const cookie = readSessionCookie(await logIn());

	const response = await request(restart()).get("/me").set("Cookie", cookie);

	expect(response.status).toBe(200);
});

test("login with a Temporary Password fails after 24 hours like a wrong password", async () => {
	const setTime = fakeDate();
	const { logIn, logLines } = await createTestApp();

	setTime(24 * HOUR - 1);
	const before = await logIn();
	setTime(24 * HOUR);
	logLines.length = 0;
	vi.mocked(scrypt).mockClear();
	const expired = await logIn();
	const expiredHashes = vi.mocked(scrypt).mock.calls.length;
	const wrongPassword = await logIn("anna", "wrong password");

	expect(before.status).toBe(200);
	expect(expired.status).toBe(401);
	expect(expired.body.error.code).toBe("INVALID_CREDENTIALS");
	expect(expired.body).toEqual(wrongPassword.body);
	expect(expired.get("Set-Cookie")).toBeUndefined();
	expect(expiredHashes).toBe(1);
	const reasons = logLines
		.map((line) => JSON.parse(line).reason)
		.filter((reason) => reason !== undefined);
	expect(reasons).toEqual(["expired Temporary Password", "wrong password"]);
});

test("a password that the User has chosen does not expire", async () => {
	const setTime = fakeDate();
	const { app, logIn, password } = await createTestApp();
	const change = await request(app)
		.put("/me/password")
		.set("Cookie", readSessionCookie(await logIn()))
		.send({ currentPassword: password, newPassword: "my own password" });
	expect(change.status).toBe(204);

	setTime(365 * 24 * HOUR);
	const login = await logIn("anna", "my own password");

	expect(login.status).toBe(200);
});

test("a login with the old password fails if the password changes while it is checked", async () => {
	const { app, logIn, password } = await createTestApp();
	const cookie = readSessionCookie(await logIn());
	const { promise: checkStarted, resolve: markStarted } =
		Promise.withResolvers<void>();
	const { promise: passwordChanged, resolve: finishCheck } =
		Promise.withResolvers<void>();
	const { scrypt: originalScrypt } =
		await vi.importActual<typeof import("node:crypto")>("node:crypto");
	// Holds back the password check of the login until the change is done.
	vi.mocked(scrypt).mockImplementationOnce((...args) => {
		markStarted();
		passwordChanged.then(() => originalScrypt(...args));
	});

	const login = logIn().then((response) => response);
	await checkStarted;
	const change = await request(app)
		.put("/me/password")
		.set("Cookie", cookie)
		.send({ currentPassword: password, newPassword: "my own password" });
	finishCheck();

	expect(change.status).toBe(204);
	expect((await login).status).toBe(401);
});

const tooManyAttempts = {
	error: {
		code: "TOO_MANY_LOGIN_ATTEMPTS",
		message: "Too many failed logins. Try again later",
	},
};

test.each(["anna", "boris"])(
	"5 failed logins as %s block further ones for 15 minutes",
	async (username) => {
		const setTime = fakeDate();
		const { logIn, password } = await createTestApp();

		for (let attempt = 1; attempt <= 5; attempt++) {
			setTime(attempt * MINUTE);
			// The letter case does not matter.
			const name = attempt % 2 ? username : username.toUpperCase();
			expect((await logIn(name, "wrong password")).status).toBe(401);
		}

		// A blocked login does not extend the block.
		for (const time of [5 * MINUTE, 20 * MINUTE - 1]) {
			setTime(time);
			const blocked = await logIn(username, password);
			expect(blocked.status).toBe(429);
			expect(blocked.body).toEqual(tooManyAttempts);
			expect(blocked.get("Set-Cookie")).toBeUndefined();
		}
		setTime(20 * MINUTE);
		const after = await logIn(username, password);
		expect(after.status).toBe(username === "anna" ? 200 : 401);
	},
);

test("a blocked login with an invalid body returns 400", async () => {
	const { app, logIn } = await createTestApp();
	for (let attempt = 1; attempt <= 5; attempt++) {
		await logIn("anna", "wrong password");
	}

	const blocked = await logIn();
	const invalid = await request(app)
		.post("/auth/login")
		.send({ username: "anna" });

	expect(blocked.status).toBe(429);
	expect(invalid.status).toBe(400);
});

test("a successful login clears the count of failed logins", async () => {
	const { logIn } = await createTestApp();

	for (let round = 1; round <= 2; round++) {
		for (let attempt = 1; attempt <= 4; attempt++) {
			expect((await logIn("anna", "wrong password")).status).toBe(401);
		}
		expect((await logIn()).status).toBe(200);
	}
});

test("logins sent at the same time do not get around the limit", async () => {
	const { logIn } = await createTestApp();

	const responses = await Promise.all(
		Array.from({ length: 8 }, () => logIn("anna", "wrong password")),
	);

	const statuses = responses.map(({ status }) => status).sort();
	expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429, 429]);
});

test("a blocked login is logged without the username", async () => {
	const { logIn, logLines } = await createTestApp();
	for (let attempt = 1; attempt <= 5; attempt++) {
		await logIn("typed-password", "wrong-password");
	}
	logLines.length = 0;

	await logIn("typed-password", "wrong-password");

	const entries = logLines
		.map((line) => JSON.parse(line))
		.filter(({ action }) => action !== undefined);
	expect(entries).toMatchObject([
		{
			level: 40,
			action: "auth.login",
			outcome: "failure",
			reason: "too many attempts",
		},
	]);
	expect(logLines.join()).not.toContain("typed-password");
	expect(logLines.join()).not.toContain("wrong-password");
});

test("the limit does not affect other usernames and other IP addresses", async () => {
	const { logIn } = await createTestApp({ trustProxy: 1 });
	for (let attempt = 1; attempt <= 5; attempt++) {
		await logIn("boris", "wrong password").set("X-Forwarded-For", "192.0.2.1");
		await logIn("anna", "wrong password").set("X-Forwarded-For", "192.0.2.2");
	}

	const otherUsername = await logIn().set("X-Forwarded-For", "192.0.2.1");
	const blocked = await logIn().set("X-Forwarded-For", "192.0.2.2");
	const otherAddress = await logIn().set("X-Forwarded-For", "192.0.2.3");

	expect(otherUsername.status).toBe(200);
	expect(blocked.status).toBe(429);
	expect(otherAddress.status).toBe(200);
});

test.each([
	["without a trusted proxy", undefined, ""],
	// The proxy adds the real address after the ones that the client sent.
	["behind one trusted proxy", 1, ", 192.0.2.1"],
])(
	"a client cannot avoid the limit with a forwarding header %s",
	async (_case, trustProxy, addedByProxy) => {
		const { logIn } = await createTestApp({ trustProxy });
		function logInFrom(address: string, password?: string) {
			return logIn("anna", password)
				.set("X-Forwarded-For", address + addedByProxy)
				.set("Forwarded", `for=${address}`);
		}
		for (let attempt = 1; attempt <= 5; attempt++) {
			await logInFrom(`198.51.100.${attempt}`, "wrong password");
		}

		const response = await logInFrom("198.51.100.6");

		expect(response.status).toBe(429);
	},
);
