import { pino } from "pino";
import request from "supertest";
import { expect, onTestFinished, test } from "vitest";
import { createCheckedApp } from "../../checked-app.ts";
import { openDatabase } from "../../db/database.ts";

test("GET /health reports that the server is running", async () => {
	const db = openDatabase(":memory:");
	onTestFinished(() => {
		db.$client.close();
	});
	const app = createCheckedApp({ db, logger: pino({ level: "silent" }) });

	const response = await request(app).get("/health");

	expect(response.status).toBe(200);
	expect(response.body).toEqual({ status: "ok" });
});
