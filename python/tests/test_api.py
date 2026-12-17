from __future__ import annotations

import pytest
import httpx
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.db import make_session_factory
from app.main import create_app
from app.models import Base, Borrower, User
from app.seed import seed_products
from app.security import hash_password

ADMIN = ("admin@test.example", "AdminPass!2026")
MANAGER = ("manager@test.example", "ManagerPass!2026")
OFFICER = ("officer@test.example", "OfficerPass!2026")
AUDITOR = ("auditor@test.example", "AuditorPass!2026")
CUSTOMER = ("customer@test.example", "CustomerPass!2026")


def build_app() -> tuple[object, sessionmaker[Session]]:
    settings = Settings(
        database_url="sqlite+pysqlite:///:memory:",
        session_secret="test-secret-" + "x" * 40,
        environment="development",
        init_db=False,
        max_upload_bytes=10 * 1024 * 1024,
    )
    app = create_app(settings)
    engine = app.state.engine
    Base.metadata.create_all(engine)
    factory = make_session_factory(engine)
    with factory() as db:
        seed_products(db)
        db.add_all(
            [
                Borrower(
                    full_name="Test Customer",
                    email=CUSTOMER[0],
                    credit_score=720,
                    monthly_income=90000,
                ),
                Borrower(
                    full_name="Second Borrower",
                    email="second@test.example",
                    credit_score=640,
                    monthly_income=50000,
                ),
            ]
        )
        db.flush()
        roles = {
            ADMIN[0]: "admin",
            MANAGER[0]: "manager",
            OFFICER[0]: "loan_officer",
            AUDITOR[0]: "auditor",
        }
        for email, password in (ADMIN, MANAGER, OFFICER, AUDITOR):
            db.add(
                User(
                    email=email,
                    display_name=roles[email].title(),
                    password_hash=hash_password(password),
                    role=roles[email],
                    active=True,
                )
            )
        db.add(
            User(
                email=CUSTOMER[0],
                display_name="Test Customer",
                password_hash=hash_password(CUSTOMER[1]),
                role="customer",
                borrower_id=1,
                active=True,
            )
        )
        db.commit()
    return app, factory


async def login(client: httpx.AsyncClient, credentials: tuple[str, str]) -> None:
    response = await client.post(
        "/api/auth/login",
        json={"email": credentials[0], "password": credentials[1]},
    )
    assert response.status_code == 200, response.text


def client_for(app: object) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


@pytest.mark.asyncio
async def test_health_and_authentication() -> None:
    app, _ = build_app()
    async with client_for(app) as client:
        assert (await client.get("/health")).json()["status"] == "ok"
        assert (await client.get("/api/loans")).status_code == 401
        await login(client, ADMIN)
        assert (await client.get("/api/auth/me")).json()["role"] == "admin"
        assert (await client.get("/api/loans")).status_code == 200
        assert (await client.post("/api/auth/logout")).status_code == 200
        assert (await client.get("/api/loans")).status_code == 401


@pytest.mark.asyncio
async def test_role_permissions() -> None:
    app, _ = build_app()
    async with client_for(app) as client:
        await login(client, AUDITOR)
        response = await client.post(
            "/api/products",
            json={
                "code": "blocked",
                "name": "Blocked",
                "min_amount": 1000,
                "max_amount": 2000,
                "min_term_months": 6,
                "max_term_months": 12,
                "interest_rate": 10,
            },
        )
        assert response.status_code == 403
        assert (await client.get("/api/audit")).status_code == 200

    async with client_for(app) as client:
        await login(client, CUSTOMER)
        assert (await client.post("/api/products", json={})).status_code == 403
        assert (await client.get("/api/loans/2")).status_code == 404


@pytest.mark.asyncio
async def test_full_loan_lifecycle_with_schedule_payment_and_statement() -> None:
    app, _ = build_app()
    async with client_for(app) as staff:
        await login(staff, OFFICER)
        created = await staff.post(
            "/api/loans",
            json={
                "borrower_id": 2,
                "product_code": "personal",
                "principal": 120000,
                "term_months": 12,
                "purpose": "Working capital",
            },
        )
        assert created.status_code == 201, created.text
        loan_id = created.json()["id"]
        assert created.json()["status"] == "pending"
        assert created.json()["interest_rate"] == 10.5
        assert (await staff.get(f"/api/loans/{loan_id}/installments")).json() == []

        approved = await staff.post(f"/api/loans/{loan_id}/decision", json={"action": "approve"})
        assert approved.status_code == 403  # officers cannot approve

    async with client_for(app) as manager:
        await login(manager, MANAGER)
        approved = await manager.post(f"/api/loans/{loan_id}/decision", json={"action": "approve"})
        assert approved.status_code == 200, approved.text
        assert approved.json()["status"] == "active"
        schedule = (await manager.get(f"/api/loans/{loan_id}/installments")).json()
        assert len(schedule) == 12
        assert schedule[-1]["status"] == "upcoming"
        disbursed = await manager.post(f"/api/loans/{loan_id}/disburse", json={})
        assert disbursed.status_code == 200
        assert disbursed.json()["loan_account_number"].startswith("LDB-")

        statement = await manager.get(f"/api/loans/{loan_id}/statement")
        assert statement.status_code == 200
        assert statement.json()["totals"]["total_due"] > 120000
        printable = await manager.get(f"/api/loans/{loan_id}/statement.html")
        assert printable.status_code == 200 and "Loan statement" in printable.text

        assessment = await manager.get(f"/api/loans/{loan_id}/assessment")
        assert assessment.status_code == 200
        assert 5 <= assessment.json()["score"] <= 95

    async with client_for(app) as customer:
        await login(customer, CUSTOMER)
        assert (await customer.get(f"/api/loans/{loan_id}")).status_code == 404

        own = await customer.post(
            "/api/loans",
            json={"product_code": "salary", "principal": 30000, "term_months": 6},
        )
        assert own.status_code == 201, own.text
        own_id = own.json()["id"]
        assert own.json()["interest_rate"] == 11.25  # customer cannot override product pricing

    async with client_for(app) as manager:
        await login(manager, MANAGER)
        assert (
            await manager.post(f"/api/loans/{own_id}/decision", json={"action": "approve"})
        ).status_code == 200

    async with client_for(app) as customer:
        await login(customer, CUSTOMER)
        summary = (await customer.get(f"/api/loans/{own_id}")).json()
        payment = await customer.post(
            f"/api/loans/{own_id}/payments",
            json={"amount": summary["total_due"], "method": "upi", "note": "Full payoff"},
        )
        assert payment.status_code == 201, payment.text
        assert payment.json()["paid_off"] is True
        assert payment.json()["remaining_balance"] == 0
        after = (await customer.get(f"/api/loans/{own_id}")).json()
        assert after["status"] == "paid"
        assert after["outstanding"] == 0
        assert (await customer.get(f"/api/payments/{payment.json()['payment_id']}/receipt")).status_code == 200


@pytest.mark.asyncio
async def test_payment_validation_and_idempotency() -> None:
    app, _ = build_app()
    async with client_for(app) as staff:
        await login(staff, OFFICER)
        loan = (
            await staff.post(
                "/api/loans",
                json={"borrower_id": 2, "product_code": "salary", "principal": 30000, "term_months": 6},
            )
        ).json()
    async with client_for(app) as manager:
        await login(manager, MANAGER)
        await manager.post(f"/api/loans/{loan['id']}/decision", json={"action": "approve"})
    async with client_for(app) as staff:
        await login(staff, OFFICER)
        body = {"amount": 1000, "method": "cash", "gateway_payment_id": "pay_once"}
        first = await staff.post(f"/api/loans/{loan['id']}/payments", json=body)
        assert first.status_code == 201
        duplicate = await staff.post(f"/api/loans/{loan['id']}/payments", json=body)
        assert duplicate.status_code == 409
        summary = (await staff.get(f"/api/loans/{loan['id']}")).json()
        over = await staff.post(
            f"/api/loans/{loan['id']}/payments",
            json={"amount": summary["total_due"] * 2, "method": "cash"},
        )
        assert over.status_code == 400


@pytest.mark.asyncio
async def test_documents_ownership_review_and_notifications() -> None:
    app, _ = build_app()
    async with client_for(app) as staff:
        await login(staff, OFFICER)
        loan = (
            await staff.post(
                "/api/loans",
                json={"borrower_id": 1, "product_code": "salary", "principal": 30000, "term_months": 6},
            )
        ).json()
        uploaded = await staff.post(
            f"/api/loans/{loan['id']}/documents",
            files={"file": ("identity.pdf", b"%PDF-1.4\ntest\n%%EOF", "application/pdf")},
            data={"category": "id_proof"},
        )
        assert uploaded.status_code == 201, uploaded.text
        doc_id = uploaded.json()["id"]

        bad_review = await staff.post(
            f"/api/documents/{doc_id}/review", json={"decision": "rejected"}
        )
        assert bad_review.status_code == 422  # rejection reason required

    async with client_for(app) as manager:
        await login(manager, MANAGER)
        reviewed = await manager.post(
            f"/api/documents/{doc_id}/review",
            json={"decision": "verified", "note": "KYC checked"},
        )
        assert reviewed.status_code == 200
        assert reviewed.json()["verification_status"] == "verified"
        assert (await manager.get("/api/analytics/insights")).status_code == 200

    async with client_for(app) as customer:
        await login(customer, CUSTOMER)
        download = await customer.get(f"/api/documents/{doc_id}")
        assert download.status_code == 200 and download.content.startswith(b"%PDF")
        assert (await customer.post(f"/api/documents/{doc_id}/review", json={"decision": "verified"})).status_code == 403
        notes = (await customer.get("/api/notifications")).json()
        assert any("Document verified" in item["title"] for item in notes)
        marked = await customer.patch("/api/notifications", params={"all_read": True})
        assert marked.json()["changed"] >= 1
        assert (await customer.get("/api/notifications", params={"unread_only": True})).json() == []

    async with client_for(app) as staff:
        await login(staff, AUDITOR)
        assert (
            await staff.post(
                f"/api/loans/{loan['id']}/documents",
                files={"file": ("x.pdf", b"%PDF", "application/pdf")},
            )
        ).status_code == 403
        assert (
            await staff.post(
                "/api/borrowers",
                json={"full_name": "Should Not Exist", "email": "nope@test.example"},
            )
        ).status_code == 403


@pytest.mark.asyncio
async def test_customer_applications_use_product_pricing() -> None:
    app, _ = build_app()
    async with client_for(app) as customer:
        await login(customer, CUSTOMER)
        unstructured = await customer.post(
            "/api/loans",
            json={"principal": 30000, "term_months": 6, "interest_rate": 1},
        )
        assert unstructured.status_code == 400

        structured = await customer.post(
            "/api/loans",
            json={
                "borrower_id": 2,
                "product_code": "salary",
                "principal": 30000,
                "term_months": 6,
                "interest_rate": 99,
            },
        )
        assert structured.status_code == 201, structured.text
        assert structured.json()["borrower_id"] == 1
        assert structured.json()["interest_rate"] == 11.25


@pytest.mark.asyncio
async def test_failed_logins_lock_account_persistently() -> None:
    app, _ = build_app()
    async with client_for(app) as client:
        for _ in range(5):
            response = await client.post(
                "/api/auth/login",
                json={"email": ADMIN[0], "password": "WrongPass!2026"},
            )
            assert response.status_code == 401
        locked = await client.post(
            "/api/auth/login", json={"email": ADMIN[0], "password": ADMIN[1]}
        )
        assert locked.status_code == 423
