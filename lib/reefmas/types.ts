// Times are ISO instants. The eligibility interval includes startsAt and excludes endsAt.
export type ReefmasRules = {
  startsAt: string;
  endsAt: string;
  timing: "paid";
  discounts: "all";
};

export type ReefmasEvaluation = {
  orderId: string; // Shopify Order GID
  orderName: string;
  createdAt: string;
  updatedAt: string;
  paidAt: string | null;
  readyAt: string | null;
  customerId: string | null; // Shopify Customer GID
  firstName: string;
  email: string;
  subtotalCents: number;
  rewardCents: 0 | 5000 | 10000;
  status: "eligible" | "waiting" | "review" | "excluded";
  reason: string;
  relevant: boolean; // include even if excluded, e.g. fees took the order over $500
};

export type ReefmasRow = Omit<ReefmasEvaluation, "relevant" | "customerId"> & {
  orderUrl: string;
  label: string | null; // personalized card identifier, never the redemption code
  issuedAt: string | null;
  issuedCents: number;
  lastCharacters: string | null;
  notification: "none" | "pending" | "sending" | "accepted" | "uncertain";
  notifiedAt: string | null;
  issuance: "none" | "issuing" | "issued" | "uncertain";
};

export type ReefmasReport = {
  rules: ReefmasRules;
  mode: "simulation" | "live";
  liveFrom: string | null;
  windowConfirmed: boolean;
  lastSyncAt: string | null;
  pendingSync: boolean;
  warning: string | null;
  rows: ReefmasRow[];
};
