// The User examples of RFC 7643 (sections 8.2 and 8.3), shortened, with
// attributes Commons does not keep.
export const FULL_USER = {
  schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
  id: "2819c223-7f76-453a-919d-413861904646",
  externalId: "701984",
  userName: "bjensen@example.com",
  name: { formatted: "Ms. Barbara J Jensen, III", familyName: "Jensen", givenName: "Barbara", middleName: "Jane", honorificPrefix: "Ms.", honorificSuffix: "III" },
  displayName: "Babs Jensen",
  nickName: "Babs",
  profileUrl: "https://login.example.com/bjensen",
  emails: [{ value: "bjensen@example.com", type: "work", primary: true }, { value: "babs@jensen.org", type: "home" }],
  addresses: [{ type: "work", streetAddress: "100 Universal City Plaza", locality: "Hollywood", country: "USA" }],
  phoneNumbers: [{ value: "555-555-5555", type: "work" }],
  userType: "Employee",
  title: "Tour Guide",
  active: true,
  password: "t1meMa$heen",
  meta: { resourceType: "User", created: "2010-01-23T04:56:22Z" },
};

const EXTENSION = "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User";
export const ENTERPRISE_USER = {
  ...FULL_USER,
  schemas: [...FULL_USER.schemas, EXTENSION],
  [EXTENSION]: { employeeNumber: "701984", costCenter: "4130", department: "Tour Operations", manager: { value: "26118915-6090-4610-87e4-49d8ca9f808d" } },
};
