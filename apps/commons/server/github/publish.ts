import { AppError } from "../errors/app-error";
import type { PublishFilesInput, PublishFilesResult } from "./client";

// Publishing ADRs to a repository (work FRD, FR-75; TDD, Client): with the
// Git Data API and an installation token, get the base branch's commit,
// create a tree with the files inline under input.path (base_tree is the
// base commit's tree, so files outside the folder stay), create a commit,
// create or force-update refs/heads/<branch>, then find the open pull
// request from that branch or open one. The real client's publishFiles
// delegates here.
//
// Cross-row stub (row 1): row 10 replaces the body with the installation
// token helper row 7's app-client.ts exports. Until then publishing says it
// isn't available.
export async function publishFiles(installationId: number, repo: string, input: PublishFilesInput): Promise<PublishFilesResult> {
  void installationId;
  void repo;
  void input;
  throw new AppError("SERVICE_UNAVAILABLE", "Publishing to GitHub isn't available yet.");
}
