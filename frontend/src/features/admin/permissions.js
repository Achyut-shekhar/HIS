// The administration permissions the screens check (the server checks the
// same on every request, each as a hospital-wide grant). Separation of duties
// (D1): HR writes staff records; IT creates logins, resets them and grants roles.
// Professional registrations: HR enters them (hr.staff.manage) and a second
// person verifies them (hr.registration.verify, the HR manager).
export const ADMIN_PERMISSIONS = Object.freeze({
  staffRead: "hr.staff.read",
  staffManage: "hr.staff.manage",
  departmentManage: "hr.department.manage",
  registrationVerify: "hr.registration.verify",
  usersRead: "platform.users.read",
  usersManage: "platform.users.manage",
  rolesManage: "platform.roles.manage",
  jobsRead: "platform.jobs.read",
});
