import type { Server } from "../api/servers";

/** Сервер помечен тегом prod: на нём защита от опасных команд включена всегда. */
export const isProd = (s: Pick<Server, "tags"> | undefined | null): boolean => !!s?.tags.some((x) => x.trim().toLowerCase() === "prod");
