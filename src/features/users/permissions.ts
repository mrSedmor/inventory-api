import { z } from "zod";

const KNOWN_PERMISSIONS = [
	"users:read",
	"users:create",
	"users:update-permissions",
	"users:set-active",
	"users:reset-password",
];

const GRANTABLE_PERMISSIONS = new Set([
	"*",
	...KNOWN_PERMISSIONS.map((permission) => `${permission.split(":")[0]}:*`),
	...KNOWN_PERMISSIONS,
]);

/** A known Permission, `*`, or `resource:*` for a known resource. */
export const permissionSchema = z
	.string()
	.refine((value) => GRANTABLE_PERMISSIONS.has(value), {
		error: ({ input }) => `Unknown Permission "${input}"`,
	});
