"""Role names and permission codes used by the API."""

from __future__ import annotations

SUPER_ADMIN = "super_admin"
BANK_ADMIN = "bank_admin"
LOAN_MANAGER = "loan_manager"
LOAN_OFFICER = "loan_officer"
CUSTOMER = "customer"
ACCOUNTANT = "accountant"

ALL_ROLES = (SUPER_ADMIN, BANK_ADMIN, LOAN_MANAGER, LOAN_OFFICER, CUSTOMER, ACCOUNTANT)
STAFF_ROLES = (SUPER_ADMIN, BANK_ADMIN, LOAN_MANAGER, LOAN_OFFICER, ACCOUNTANT)
ADMIN_ROLES = (SUPER_ADMIN, BANK_ADMIN)
APPROVAL_ROLES = (SUPER_ADMIN, BANK_ADMIN, LOAN_MANAGER)
OFFICER_ROLES = (SUPER_ADMIN, BANK_ADMIN, LOAN_MANAGER, LOAN_OFFICER)

ROLE_DESCRIPTIONS = {
    SUPER_ADMIN: "Full system access including user and settings management",
    BANK_ADMIN: "Administrative access to operations and reports",
    LOAN_MANAGER: "Approves loans, manages officers and disbursements",
    LOAN_OFFICER: "Reviews applications, verifies documents and records notes",
    CUSTOMER: "Access to own profile, applications, loans and payments only",
    ACCOUNTANT: "Read-only financial reporting and reconciliation access",
}

PERMISSIONS = {
    "customers.read": "View customers",
    "customers.write": "Create and edit customers",
    "customers.delete": "Deactivate customers",
    "applications.read": "View loan applications",
    "applications.write": "Create and edit applications",
    "applications.review": "Review and decide applications",
    "disbursements.write": "Confirm disbursements",
    "payments.read": "View payments",
    "payments.write": "Record and verify payments",
    "payments.refund": "Issue refunds",
    "documents.read": "View documents",
    "documents.review": "Verify or reject documents",
    "reports.read": "View reports and analytics",
    "audit.read": "View audit logs",
    "settings.write": "Change system settings",
    "users.write": "Manage users and roles",
    "ai.use": "Use SmartBank AI",
}

ROLE_PERMISSIONS = {
    SUPER_ADMIN: set(PERMISSIONS),
    BANK_ADMIN: set(PERMISSIONS) - {"settings.write", "users.write"},
    LOAN_MANAGER: {
        "customers.read",
        "applications.read",
        "applications.write",
        "applications.review",
        "disbursements.write",
        "payments.read",
        "documents.read",
        "documents.review",
        "reports.read",
        "ai.use",
    },
    LOAN_OFFICER: {
        "customers.read",
        "customers.write",
        "applications.read",
        "applications.write",
        "payments.read",
        "documents.read",
        "documents.review",
        "reports.read",
        "ai.use",
    },
    CUSTOMER: {
        "applications.read",
        "applications.write",
        "payments.read",
        "payments.write",
        "documents.read",
        "documents.write",
        "ai.use",
    },
    ACCOUNTANT: {"reports.read", "payments.read", "applications.read", "customers.read", "ai.use"},
}
