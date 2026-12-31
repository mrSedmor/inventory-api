import { createProtectedRouter } from "../auth/protected-router.ts";

const routes = createProtectedRouter();

routes.get("/me", [], (_req, res) => {
	res.json(res.locals.user);
});

export const meRouter = routes.router;
