export const BROKEN_LINK_STORE_ORIGIN = "https://coralsanonymous.com";

export type BrokenLinkIssue = {
  url: string;
  status: 404 | 410;
  sourceCount: number;
  sources: string[];
};

export type BrokenLinkReport = {
  startedAt: string;
  finishedAt: string;
  pagesScanned: number;
  linksChecked: number;
  unverified: number;
  incomplete: boolean;
  issues: BrokenLinkIssue[];
};
