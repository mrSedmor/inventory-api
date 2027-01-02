import { expect, test } from "vitest";
import { loadConfig } from "./config.ts";

test("uses the defaults when no variable is set", () => {
	expect(loadConfig({})).toEqual({
		PORT: 3000,
		HOST: "127.0.0.1",
		DATABASE_PATH: "./data/inventory.db",
		LOG_LEVEL: "info",
		TRUST_PROXY: 0,
		API_DOCS: false,
	});
});

test("reads values from the environment", () => {
	const env = {
		PORT: "8080",
		HOST: "0.0.0.0",
		DATABASE_PATH: "./other.db",
		LOG_LEVEL: "debug",
		TRUST_PROXY: "2",
		API_DOCS: "true",
	};

	expect(loadConfig(env)).toEqual({
		...env,
		PORT: 8080,
		TRUST_PROXY: 2,
		API_DOCS: true,
	});
});

test("API_DOCS=false turns the documentation off", () => {
	expect(loadConfig({ API_DOCS: "false" }).API_DOCS).toBe(false);
});

test.each([
	["PORT", "abc"],
	["PORT", ""],
	["PORT", "70000"],
	["HOST", ""],
	["DATABASE_PATH", ""],
	["LOG_LEVEL", "loud"],
	["TRUST_PROXY", ""],
	["TRUST_PROXY", "-1"],
	["TRUST_PROXY", "1.5"],
	["TRUST_PROXY", "true"],
	["API_DOCS", ""],
	["API_DOCS", "1"],
	["API_DOCS", "TRUE"],
])("rejects %s=%j and names the variable", (name, value) => {
	expect(() => loadConfig({ [name]: value })).toThrow(name);
});
