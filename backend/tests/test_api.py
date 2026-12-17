from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app


@pytest.fixture()
def client(tmp_path: Path) -> TestClient:
    settings = Settings(
        supabase_url='',
        supabase_key='',
        supabase_bucket='loan-documents',
        local_db_path=tmp_path / 'test_ledgerly.db',
        local_upload_dir=tmp_path / 'uploads',
        backend_api_token='test-backend-service-token-1234567890',
        max_upload_bytes=1024,
    )
    app = create_app(settings)
    return TestClient(app, headers={'Authorization': 'Bearer test-backend-service-token-1234567890'})


def test_health_and_seeded_dashboard(client: TestClient) -> None:
    unauthenticated = TestClient(client.app)
    assert unauthenticated.get('/health').status_code == 200
    assert unauthenticated.get('/api/dashboard').status_code == 401
    assert unauthenticated.post('/api/ai/insights').status_code == 401
    unauthorized = client.get('/api/dashboard', headers={'Authorization': 'Bearer wrong-token'})
    assert unauthorized.status_code == 401
    health = client.get('/health')
    assert health.status_code == 200
    assert health.json() == {'status': 'ok'}

    dashboard = client.get('/api/dashboard')
    assert dashboard.status_code == 200
    body = dashboard.json()
    assert len(body['loans']) >= 4
    assert len(body['borrowers']) >= 4
    assert body['stats']['totalDisbursed'] > 0
    assert body['system']['storageMode'] == 'local'


def test_create_approve_upload_and_payoff_loan(client: TestClient) -> None:
    create_res = client.post(
        '/api/loans',
        json={
            'newBorrower': {
                'fullName': 'Alex Mercer',
                'email': 'alex.mercer@example.com',
                'creditScore': '740',
                'monthlyIncome': '7500',
            },
            'principal': '1200',
            'interestRate': '0',
            'termMonths': '2',
            'purpose': 'Test micro-loan',
        },
    )
    assert create_res.status_code == 201
    loan_id = create_res.json()['id']
    assert create_res.json()['status'] == 'pending'

    # Payments are blocked until a pending loan is approved
    early_pay = client.post(
        f'/api/loans/{loan_id}/payments',
        json={'amount': 600, 'method': 'card', 'note': 'Early attempt'},
    )
    assert early_pay.status_code == 400

    approve_res = client.patch(f'/api/loans/{loan_id}/status', json={'action': 'approve'})
    assert approve_res.status_code == 200
    assert approve_res.json()['status'] == 'active'

    # Unsupported file extensions must be rejected
    bad_upload = client.post(
        f'/api/loans/{loan_id}/documents',
        files={'file': ('script.exe', b'binary', 'application/octet-stream')},
        data={'category': 'id_proof'},
    )
    assert bad_upload.status_code == 400

    pdf_bytes = b'%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n'
    upload_res = client.post(
        f'/api/loans/{loan_id}/documents',
        files={'file': ('passport.pdf', pdf_bytes, 'application/pdf')},
        data={'category': 'id_proof'},
    )
    assert upload_res.status_code == 201
    doc = upload_res.json()['document']
    assert doc['fileName'] == 'passport.pdf'
    assert doc['category'] == 'id_proof'

    download_res = client.get(f'/api/documents/{doc["id"]}')
    assert download_res.status_code == 200
    assert download_res.content == pdf_bytes

    assess_res = client.post('/api/ai/assess', json={'loanId': loan_id})
    assert assess_res.status_code == 200
    assert 5 <= assess_res.json()['riskScore'] <= 95

    first_payment = client.post(
        f'/api/loans/{loan_id}/payments',
        json={'amount': 600, 'method': 'bank_transfer', 'note': 'Installment 1'},
    )
    assert first_payment.status_code == 201
    assert first_payment.json()['paidOff'] is False
    assert first_payment.json()['loanStatus'] == 'active'
    payment_id = first_payment.json()['payment']['id']

    receipt_res = client.get(f'/api/payments/{payment_id}/receipt')
    assert receipt_res.status_code == 200
    receipt = receipt_res.json()
    assert receipt['amount'] == 600.0
    assert receipt['remainingBalance'] == 600.0
    assert receipt['note'] == 'Installment 1'

    # Overpayments above remaining balance are rejected
    overpay = client.post(
        f'/api/loans/{loan_id}/payments',
        json={'amount': 900, 'method': 'card'},
    )
    assert overpay.status_code == 400

    final_payment = client.post(
        f'/api/loans/{loan_id}/payments',
        json={
            'amount': 600,
            'method': 'razorpay',
            'note': 'Razorpay final payoff',
            'gatewayPaymentId': 'pay_test_123',
        },
    )
    assert final_payment.status_code == 201
    assert final_payment.json()['paidOff'] is True
    assert final_payment.json()['loanStatus'] == 'paid'
    assert final_payment.json()['remainingBalance'] == 0.0
    assert final_payment.json()['payment']['method'] == 'razorpay'

    delete_res = client.delete(f'/api/documents/{doc["id"]}')
    assert delete_res.status_code == 200
    assert client.get(f'/api/documents/{doc["id"]}').status_code == 404


def test_production_configuration_rejects_local_fallback(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from backend.app.config import Settings

    monkeypatch.setenv('APP_ENV', 'production')
    monkeypatch.delenv('SUPABASE_URL', raising=False)
    monkeypatch.delenv('SUPABASE_SERVICE_ROLE_KEY', raising=False)
    monkeypatch.setenv('BACKEND_API_TOKEN', 'production-token-long-enough-[REDACTED]')
    with pytest.raises(RuntimeError, match='requires Supabase storage'):
        Settings.from_env(tmp_path)


def test_upload_size_limit_is_enforced_before_store(client: TestClient) -> None:
    response = client.post(
        '/api/loans/1/documents',
        files={'file': ('large.pdf', b'x' * 1025, 'application/pdf')},
        data={'category': 'id_proof'},
    )
    assert response.status_code == 413


def test_portfolio_insights(client: TestClient) -> None:
    response = client.post('/api/ai/insights')
    assert response.status_code == 200
    data = response.json()
    assert 'headline' in data
    assert isinstance(data['insights'], list) and len(data['insights']) >= 1
