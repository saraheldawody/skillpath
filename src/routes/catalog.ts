import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import {
	type AiStatus,
	aiStatusSchema,
	catalogSchema,
} from "../api/schemas.js";
import type { Dataset } from "../domain/data.js";

export type CatalogRoutesOptions = { dataset: Dataset; aiStatus: AiStatus };

const byName = new Intl.Collator("en").compare;

/** What the page needs before anything else (D32): the AI status and the names to pick from. */
export const catalogRoutes: FastifyPluginAsyncZod<
	CatalogRoutesOptions
> = async (app, { dataset, aiStatus }) => {
	const catalog = {
		skills: dataset.skills
			.map(({ id, name }) => ({ id, name }))
			.toSorted((a, b) => byName(a.name, b.name)),
		roles: dataset.roles
			.map(({ id, name }) => ({ id, name }))
			.toSorted((a, b) => byName(a.name, b.name)),
	};

	app.get(
		"/status",
		{ schema: { response: { 200: aiStatusSchema } } },
		async () => ({ ai: aiStatus }),
	);

	/** Skill and role names, A to Z, for the profile's pickers. */
	app.get(
		"/catalog",
		{ schema: { response: { 200: catalogSchema } } },
		async () => catalog,
	);
};
