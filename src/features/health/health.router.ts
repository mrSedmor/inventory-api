import { createPublicRouter } from "../../public-router.ts";

const routes = createPublicRouter();

routes.get("/health", (_req, res) => {
	res.json({ status: "ok" });
});

export const healthRouter = routes.router;
