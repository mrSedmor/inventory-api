import { z } from "zod";
import { createPublicRouter } from "../../public-router.ts";

const routes = createPublicRouter();

routes.get(
	"/health",
	(_req, res) => {
		res.json({ status: "ok" });
	},
	{
		docs: {
			summary: "Перевірити, чи працює сервер",
			description: "Відповідає, якщо сервер запущений і приймає запити.",
			tag: "Стан сервера",
			response: {
				status: 200,
				description: "Сервер працює.",
				body: z.object({
					status: z.literal("ok").meta({ description: "Завжди `ok`." }),
				}),
			},
		},
	},
);

export const healthRouter = routes;
