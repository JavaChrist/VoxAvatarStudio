import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { filterProjectCards, presentProjectCard, stripSignedUrls } from "./views.ts";
import type { ProjectCard } from "../projects/library.ts";

const card = (partial: Partial<ProjectCard>): ProjectCard => ({
  id: "abc",
  topic: "Sujet",
  tone: "pedagogique",
  duration: "15-30",
  formats: ["9:16"],
  status: "draft",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  folderId: null,
  favorite: false,
  archivedAt: null,
  thumbnail: null,
  kind: null,
  ...partial,
});

describe("vues MCP", () => {
  it("retire les URLs http(s)", () => {
    const cleaned = stripSignedUrls({
      ok: true,
      fal: "https://v3.fal.media/secret",
      nested: { url: "https://example.test/x" },
      path: "projects/abc/voice.mp3",
    }) as Record<string, unknown>;
    assert.equal(cleaned.ok, true);
    assert.equal(cleaned.fal, undefined);
    assert.deepEqual(cleaned.nested, {});
    assert.equal(cleaned.path, "projects/abc/voice.mp3");
  });

  it("filtre les cartes et n'expose pas de miniature signée", () => {
    const cards = [
      card({ id: "1", favorite: true, folderId: "fold" }),
      card({ id: "2", archivedAt: "2026-01-02T00:00:00.000Z" }),
    ];
    const favorites = filterProjectCards(cards, { favorite: true });
    assert.equal(favorites.length, 1);
    const first = favorites[0];
    assert.ok(first);
    assert.equal(presentProjectCard(first).id, "1");
    assert.equal("thumbnail" in presentProjectCard(first), false);
    assert.equal("ownerUid" in presentProjectCard(first), false);
  });
});
