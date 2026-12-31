import { z } from "zod";

const KNOWN_PERMISSIONS = [
	"users:read",
	"users:create",
	"users:update-permissions",
	"users:set-active",
	"users:reset-password",
] as const;

export type KnownPermission = (typeof KNOWN_PERMISSIONS)[number];

const GRANTABLE_PERMISSIONS = new Set<string>([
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

/** Checks for a single known Permission. Wildcards are not included. */
export function isKnownPermission(value: unknown): value is KnownPermission {
	return KNOWN_PERMISSIONS.some((permission) => permission === value);
}
