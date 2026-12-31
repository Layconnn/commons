import type { Prisma, PrismaClient } from "../../app/generated/prisma/client";
import type { GitHubRepo } from "./client";

type Db = PrismaClient | Prisma.TransactionClient;

// The repositories an installation covers (work TDD, Connect; FRD FR-48,
// FR-49): stored when connecting and when GitHub reports new permissions;
// the webhook adds and removes single repositories. Repositories no longer
// listed are marked removed (their links stay as history). Names are
// lower-cased for matching.
export async function saveRepositories(db: Db, installationRef: string, repos: readonly GitHubRepo[]): Promise<number> {
  const now = new Date();
  for (const repo of repos) {
    const data = {
      installationRef, fullName: repo.fullName.toLowerCase(), isPrivate: repo.isPrivate, defaultBranch: repo.defaultBranch,
      canWriteContents: repo.canWriteContents, removedAt: null,
    };
    await db.gitHubRepository.upsert({ where: { repoId: BigInt(repo.repoId) }, create: { ...data, repoId: BigInt(repo.repoId) }, update: data });
  }
  await db.gitHubRepository.updateMany({
    where: { installationRef, removedAt: null, repoId: { notIn: repos.map((repo) => BigInt(repo.repoId)) } },
    data: { removedAt: now },
  });
  return repos.length;
}
