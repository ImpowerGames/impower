import { ticketsRepo } from "../../repos.mjs";
import { resolveIdentity } from "../../github-app.mjs";

export const TOOL_MARK = "<!-- ask-maintainer: posted by the tool -->";
export const TOKEN_PERMISSIONS = Object.freeze({ issues: "write" });

export function maintainerIdentity(repos, options = {}) {
  return resolveIdentity({ ...options, repo: ticketsRepo(repos), app: repos.maintainer.app, permissions: TOKEN_PERMISSIONS, userAgent: "ask-maintainer" });
}

export function actorOf(user, { maintainerLogin, app }) {
  if (typeof user?.login !== "string" || !user.login) return "other";
  const login = user.login.toLowerCase();
  if (app?.slug && login === `${app.slug.toLowerCase()}[bot]`) return "tool";
  if (login === maintainerLogin?.toLowerCase()) return "maintainer";
  return "other";
}

export function isMarked(body) {
  return (body ?? "").replace(/\r\n/g, "\n").split("\n").some((line) => line.trim() === TOOL_MARK);
}

export function commentAuthor(comment, who) {
  if (who.app?.id && comment?.performed_via_github_app?.id === who.app.id) return "tool";
  const actor = actorOf(comment?.user, who);
  if (actor === "maintainer" && isMarked(comment.body)) return "tool";
  return actor;
}
