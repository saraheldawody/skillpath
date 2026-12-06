import type { Skill } from "./data.js";

/**
 * Short names people type, mapped to the exact name in skills.json.
 * Keys are lower case; matching is case-insensitive.
 */
export const skillAliases: Readonly<Record<string, string>> = {
	go: "Golang",
	ts: "TypeScript",
	js: "JavaScript",
	node: "Node.js",
	nodejs: "Node.js",
	react: "React.js",
	reactjs: "React.js",
	vue: "Vue.js",
	next: "Next.js",
	nextjs: "Next.js",
	nest: "Nest.js",
	nestjs: "Nest.js",
	express: "Express.js",
	postgres: "PostgreSQL",
	k8s: "Kubernetes",
	gcp: "Google Cloud",
	ml: "Machine Learning",
	mongo: "MongoDB",
	spring: "Spring Boot",
	csharp: "C#",
	dotnet: ".NET",
	"power bi": "Microsoft Power BI",
};

export type SkillGraph = {
	/** The skill with this id, or undefined. */
	readonly getSkill: (id: number) => Skill | undefined;
	/** Parent, grandparent and so on, nearest first. Empty for a root or an unknown id. */
	readonly ancestors: (id: number) => readonly Skill[];
	/** Direct children, in skills.json order. Empty for a leaf or an unknown id. */
	readonly children: (id: number) => readonly Skill[];
	/** Case-insensitive exact name first, then an alias such as "Go" or "TS". */
	readonly findSkillByName: (name: string) => Skill | undefined;
};

/** Indexes the skills once and returns pure lookup functions over them. */
export function buildGraph(skills: readonly Skill[]): SkillGraph {
	const byId = new Map<number, Skill>();
	const byName = new Map<string, Skill>();
	const childrenById = new Map<number, Skill[]>();

	for (const skill of skills) {
		byId.set(skill.id, skill);
		const key = normalize(skill.name);
		if (!byName.has(key)) {
			byName.set(key, skill);
		}
		if (skill.parent_id !== null) {
			const siblings = childrenById.get(skill.parent_id) ?? [];
			siblings.push(skill);
			childrenById.set(skill.parent_id, siblings);
		}
	}

	const getSkill = (id: number): Skill | undefined => byId.get(id);

	const ancestors = (id: number): readonly Skill[] => {
		const result: Skill[] = [];
		const seen = new Set<number>([id]);
		let parentId = byId.get(id)?.parent_id ?? null;
		while (parentId !== null) {
			if (seen.has(parentId)) {
				throw new Error(
					`skills.json has a parent cycle: skill ${id} leads back to skill ${parentId}`,
				);
			}
			seen.add(parentId);
			const parent = byId.get(parentId);
			if (parent === undefined) {
				break;
			}
			result.push(parent);
			parentId = parent.parent_id;
		}
		return result;
	};

	const noChildren: readonly Skill[] = [];
	const children = (id: number): readonly Skill[] =>
		childrenById.get(id) ?? noChildren;

	const findSkillByName = (name: string): Skill | undefined => {
		const key = normalize(name);
		const exact = byName.get(key);
		if (exact !== undefined) {
			return exact;
		}
		const target = skillAliases[key];
		return target === undefined ? undefined : byName.get(normalize(target));
	};

	return { getSkill, ancestors, children, findSkillByName };
}

function normalize(name: string): string {
	return name.trim().replace(/\s+/g, " ").toLowerCase();
}
