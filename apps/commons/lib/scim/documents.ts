import { SCIM_PAGE_SIZE } from "../enterprise/limits";

// What Commons' SCIM endpoint supports (H7 FRD, FR-65; RFC 7643, sections 5
// to 7): Users only, with patch and simple filters.

export const USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User";
export const LIST_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
const CONFIG_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig";
const RESOURCE_TYPE_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:ResourceType";
const SCHEMA_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:Schema";

export function listResponse(resources: readonly unknown[], totalResults = resources.length, startIndex = 1) {
  return { schemas: [LIST_SCHEMA], totalResults, startIndex, itemsPerPage: resources.length, Resources: resources };
}

export function serviceProviderConfig(baseUrl: string) {
  const off = { supported: false };
  return {
    schemas: [CONFIG_SCHEMA],
    patch: { supported: true },
    bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
    filter: { supported: true, maxResults: SCIM_PAGE_SIZE },
    changePassword: off,
    sort: off,
    etag: off,
    authenticationSchemes: [{ type: "oauthbearertoken", name: "SCIM token", description: "A SCIM token created by the workspace owner, sent as Authorization: Bearer.", primary: true }],
    meta: { resourceType: "ServiceProviderConfig", location: `${baseUrl}/ServiceProviderConfig` },
  };
}

export function userResourceType(baseUrl: string) {
  return {
    schemas: [RESOURCE_TYPE_SCHEMA],
    id: "User", name: "User", endpoint: "/Users", description: "A member of the workspace.", schema: USER_SCHEMA, schemaExtensions: [],
    meta: { resourceType: "ResourceType", location: `${baseUrl}/ResourceTypes/User` },
  };
}

type Options = { type?: "string" | "boolean" | "complex"; description: string; required?: boolean; caseExact?: boolean; multiValued?: boolean; mutability?: "readOnly" | "readWrite" | "immutable"; returned?: "default" | "always"; uniqueness?: "none" | "server"; subAttributes?: unknown[] };
function attributeOf(name: string, options: Options) {
  const { type = "string", description, required = false, caseExact = false, multiValued = false, mutability = "readWrite", returned = "default", uniqueness = "none", subAttributes } = options;
  return { name, type, multiValued, description, required, ...(type === "string" ? { caseExact } : {}), mutability, returned, uniqueness, ...(subAttributes ? { subAttributes } : {}) };
}

export function userSchema(baseUrl: string) {
  return {
    schemas: [SCHEMA_SCHEMA],
    id: USER_SCHEMA, name: "User", description: "A member of the workspace.",
    attributes: [
      attributeOf("userName", { description: "The person's email address, at a domain the workspace verified.", required: true, mutability: "immutable", uniqueness: "server" }),
      attributeOf("name", {
        type: "complex", description: "The person's name.",
        subAttributes: [
          attributeOf("formatted", { description: "The full name." }),
          attributeOf("givenName", { description: "The given name." }),
          attributeOf("familyName", { description: "The family name." }),
        ],
      }),
      attributeOf("displayName", { description: "The name shown in Commons for a managed account." }),
      attributeOf("active", { type: "boolean", description: "Whether the person is a member of the workspace." }),
      attributeOf("emails", {
        type: "complex", multiValued: true, description: "The person's email address, the same as userName.", mutability: "immutable",
        subAttributes: [
          attributeOf("value", { description: "The email address.", mutability: "immutable" }),
          attributeOf("type", { description: "Always work.", mutability: "immutable" }),
          attributeOf("primary", { type: "boolean", description: "Always true.", mutability: "immutable" }),
        ],
      }),
    ],
    meta: { resourceType: "Schema", location: `${baseUrl}/Schemas/${USER_SCHEMA}` },
  };
}
