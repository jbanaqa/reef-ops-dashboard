export const statuses = ["PENDING_APPROVAL", "PENDING", "APPROVED", "REJECTED", "COMPLETED", "TRASH"] as const;
export type WholesaleStatus = typeof statuses[number];
export const inboxStatuses: WholesaleStatus[] = ["PENDING_APPROVAL", "PENDING"];

export type WholesaleSummary = {
  id: string;
  reference: string;
  submittedAt: string;
  contactName: string;
  companyName: string;
  email: string;
  status: WholesaleStatus;
  hasPermit: boolean;
  setupPending: boolean;
  setupCompletedAt: string | null;
  notification: string;
};

export type WholesaleDetail = WholesaleSummary & {
  address1: string;
  address2: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  website: string;
  referral: string;
  supplierChallenges: string;
  productInterests: string;
  version: number;
  events: {status: WholesaleStatus | "SUBMITTED"; comment: string; createdAt: string; imported: boolean}[];
};
