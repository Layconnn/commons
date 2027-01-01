import { appOrigin } from "../webhooks/payload";

// What an administrator pastes into their identity provider, and the start of
// every resource's location (H7 FRD, F10.1).
export const scimBaseUrl = () => `${appOrigin()}/api/scim/v2`;
