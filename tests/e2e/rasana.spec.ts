import { expect, test, type Page } from '@playwright/test';

/**
 * Browser end-to-end tests against the real stack:
 *   Next.js (:3000) → NestJS API (:4000) → PostgreSQL + Redis, with the worker consuming BullMQ jobs.
 * The Basalam connection flow uses tests/e2e/fake-basalam.mjs as the marketplace (see docs/TESTING.md).
 *
 * Every test run uses a fresh email address, so the suite is repeatable against the same database.
 */

const PASSWORD = 'Str0ngPass!234';
const stamp = Date.now();
const email = `e2e.${stamp}@example.test`;
const orgName = `E2E Org ${stamp}`;
const productName = `محصول آزمایشی ${stamp}`;
const productSku = `E2E-${stamp}`;
const customerName = `مشتری آزمایشی ${stamp}`;

async function login(page: Page, mail: string, password: string) {
  await page.goto('/login');
  await page.fill('#email', mail);
  await page.fill('#password', password);
  await page.click('button[type=submit]');
  // Wait until the session is established (the access token is held in memory and org selection resolves).
  await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
  // Wait for the app shell (or organization selection) to finish booting.
  await expect(page.getByTestId('org-switcher').or(page.locator('#org-name'))).toBeVisible({ timeout: 15_000 });
}

test.describe.serial('Rasana end-to-end', () => {
  test('1. registration → login → organization creation → dashboard', async ({ page }) => {
    await page.goto('/register');
    await page.fill('#name', 'کاربر آزمایشی');
    await page.fill('#email', email);
    await page.fill('#password', PASSWORD);
    await page.fill('#confirmPassword', PASSWORD);
    await page.click('button[type=submit]');
    await expect(page.getByText('ثبت‌نام موفق')).toBeVisible();

    await login(page, email, PASSWORD);
    await expect(page).toHaveURL(/\/select-organization/);

    await page.fill('#org-name', orgName);
    await page.click('form button[type=submit]');
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByTestId('org-switcher')).toContainText(orgName, { timeout: 20_000 });
    // Dashboard comes from the real API: fresh organization has zero revenue.
    await expect(page.getByTestId('kpi-revenue')).toContainText('۰');
    await expect(page.getByTestId('kpi-products')).toBeVisible();
  });

  test('2. product creation, inventory adjustment and image upload', async ({ page }) => {
    await login(page, email, PASSWORD);
    await expect(page).toHaveURL(/\/dashboard/);

    await page.goto('/products/new');
    await page.fill('#name', productName);
    await page.fill('#sku', productSku);
    await page.fill('#price', '250000');
    await page.fill('#stock', '15');
    await page.getByRole('combobox', { name: /وضعیت|status/i }).click();
    await page.getByRole('option', { name: 'فعال' }).click();
    await page.click('button[type=submit]');
    await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { name: productName })).toBeVisible();

    // Inventory adjustment through the dialog.
    await page.getByRole('button', { name: 'اصلاح موجودی' }).click();
    await page.fill('#adj-qty', '-5');
    await page.fill('#adj-reason', 'شمارش انبار');
    await page.getByRole('dialog').getByRole('button', { name: 'اعمال' }).click();
    await expect(page.getByText('با موفقیت ذخیره شد')).toBeVisible();
    await expect(page.getByText('شمارش انبار')).toBeVisible();
    await expect(page.locator('text=/موجودی/').first()).toBeVisible();

    // Upload a real PNG (1×1) through the file input.
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.locator('input[type=file]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png });
    await expect(page.locator(`img[alt="${productName}"]`).first()).toBeVisible();

    // The product appears in the list with search.
    await page.goto('/products');
    await page.getByLabel('جستجو...').fill(productSku);
    await expect(page.getByRole('link', { name: productName })).toBeVisible();
  });

  test('3. customer creation and manual order lifecycle (state machine + payments)', async ({ page }) => {
    await login(page, email, PASSWORD);
    await page.goto('/customers');
    await page.getByRole('button', { name: 'مشتری جدید' }).first().click();
    await page.fill('#c-name', customerName);
    await page.fill('#c-phone', '09121234567');
    await page.fill('#c-city', 'تهران');
    await page.getByRole('dialog').getByRole('button', { name: 'ذخیره' }).click();
    await expect(page.getByRole('link', { name: customerName })).toBeVisible();

    await page.goto('/orders/new');
    // Add the product created in test 2 (search filters the picker).
    await page.getByPlaceholder('جستجو...').fill(productSku);
    await page.getByRole('button', { name: new RegExp(productSku) }).click();
    await page.fill('#o-shipcost', '30000');
    // Customer picker (Radix Select)
    await page.getByRole('combobox').filter({ hasText: 'بدون مشتری' }).click();
    await page.getByRole('option', { name: new RegExp(customerName) }).click();
    await expect(page.getByTestId('order-total')).toContainText('۲۸۰٬۰۰۰');
    await page.getByTestId('create-order').click();
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { name: /جزئیات سفارش/ })).toBeVisible();

    // PENDING → CONFIRMED (stock decremented server-side)
    await page.getByTestId('transition-CONFIRMED').click();
    await page.getByRole('dialog').getByRole('button', { name: 'تأیید' }).click();
    await expect(page.getByText('به‌روزرسانی شد').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('transition-PROCESSING')).toBeVisible();
    await expect(page.getByTestId('transition-CANCELLED')).toBeVisible();

    // Record full payment
    await page.getByRole('button', { name: 'ثبت پرداخت' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'ذخیره' }).click();
    await expect(page.getByText('پرداخت شده').first()).toBeVisible();

    // PROCESSING → SHIPPED → DELIVERED
    await page.getByTestId('transition-PROCESSING').click();
    await page.getByRole('dialog').getByRole('button', { name: 'تأیید' }).click();
    await expect(page.getByTestId('transition-SHIPPED')).toBeVisible();
    await page.getByTestId('transition-SHIPPED').click();
    await page.fill('#tr-tracking', 'TRK-E2E-1');
    await page.getByRole('dialog').getByRole('button', { name: 'تأیید' }).click();
    await expect(page.getByTestId('transition-DELIVERED')).toBeVisible();
    await page.getByTestId('transition-DELIVERED').click();
    await page.getByRole('dialog').getByRole('button', { name: 'تأیید' }).click();
    // DELIVERED is not terminal: only REFUNDED is offered, and no CANCELLED.
    await expect(page.getByTestId('transition-REFUNDED')).toBeVisible();
    await expect(page.getByTestId('transition-CANCELLED')).toHaveCount(0);

    // Customer page now shows the order and total spend.
    await page.goto('/customers');
    await page.getByRole('link', { name: customerName }).click();
    await expect(page.getByText('۱').first()).toBeVisible();
    await expect(page.getByText('۲۸۰٬۰۰۰').first()).toBeVisible();
  });

  test('4. dashboard and analytics reflect the real data', async ({ page }) => {
    await login(page, email, PASSWORD);
    await expect(page.getByTestId('kpi-revenue')).toContainText('۲۸۰٬۰۰۰');
    await expect(page.getByTestId('kpi-orders')).toContainText('۱');
    await page.getByTestId('range-7d').click();
    await expect(page.getByTestId('kpi-revenue')).toContainText('۲۸۰٬۰۰۰');

    await page.goto('/analytics');
    await expect(page.getByRole('heading', { name: 'تحلیل‌ها' })).toBeVisible();
    await expect(page.getByRole('link', { name: productName }).first()).toBeVisible();
  });

  test('5. Basalam integration connection flow (OAuth2 via fake Basalam) and manual sync', async ({ page }) => {
    await login(page, email, PASSWORD);
    await page.goto('/integrations/basalam');
    await expect(page.getByRole('heading', { name: 'راه‌اندازی اتصال باسلام' })).toBeVisible();

    // Unsupported capabilities are surfaced honestly.
    await expect(page.getByText('PKCE').first()).toBeVisible();
    await expect(page.getByText('Token revocation').first()).toBeVisible();

    // Switch to OAuth tab and start the flow → browser goes to fake SSO → redirects back → callback page completes.
    await page.getByRole('tab', { name: /OAuth2/ }).click();
    await page.getByTestId('connect-oauth').click();
    await expect(page).toHaveURL(/\/integrations\/basalam$/, { timeout: 30_000 });
    await expect(page.getByTestId('basalam-connected')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('basalam-connected')).toContainText('غرفه آزمایشی');
    await expect(page.getByTestId('basalam-connected')).toContainText('555');

    // Trigger a FULL sync through the API → BullMQ → worker; the job reaches COMPLETED.
    await page.getByTestId('sync-full').click();
    await expect(page.getByText('همگام‌سازی در صف قرار گرفت')).toBeVisible();
    await expect(page.locator('table').first().getByText('تکمیل شده').first()).toBeVisible({ timeout: 45_000 });

    // Synced products and the marketplace order are now visible in Rasana.
    await page.goto('/products');
    await page.getByLabel('جستجو...').fill('E2E-BAG-1');
    await expect(page.getByRole('link', { name: 'کوله پشتی کوهنوردی' })).toBeVisible();
    await page.goto('/orders');
    await expect(page.getByRole('link', { name: 'BSL-5001' })).toBeVisible();

    // Push the marketplace order forward: CONFIRMED → calls set-preparation on Basalam.
    await page.getByRole('link', { name: 'BSL-5001' }).click();
    await page.getByTestId('transition-CONFIRMED').click();
    await page.getByRole('dialog').getByRole('button', { name: 'تأیید' }).click();
    await expect(page.getByTestId('transition-PROCESSING')).toBeVisible();
  });

  test('6. team management, notifications, audit logs and settings', async ({ page }) => {
    await login(page, email, PASSWORD);
    await page.goto('/team');
    await page.getByTestId('invite-member').click();
    await page.getByTestId('invite-email').fill(`invitee.${stamp}@example.test`);
    await page.getByTestId('invite-submit').click();
    await expect(page.getByText(`invitee.${stamp}@example.test`).first()).toBeVisible();

    await page.goto('/audit-logs');
    await expect(page.getByText('integration.connected').first()).toBeVisible();
    await expect(page.getByText('order.status_changed').first()).toBeVisible();

    await page.goto('/notifications');
    await expect(page.getByText(/تکمیل شد/).first()).toBeVisible();
    await expect(page.getByText(/همگام.سازی موفق/).first()).toBeVisible();
    await expect(page.getByText('سفارش جدید از بازارگاه').first()).toBeVisible();

    await page.goto('/settings');
    await page.fill('#s-prefix', 'E2E');
    await page.getByRole('button', { name: 'ذخیره' }).first().click();
    await expect(page.getByText('با موفقیت ذخیره شد')).toBeVisible();
  });

  test('7. unauthenticated visitors are redirected to login and logout clears the session', async ({ page }) => {
    await page.context().clearCookies();
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/);
    await login(page, email, PASSWORD);
    await expect(page).toHaveURL(/\/dashboard/);
    await page.getByTestId('user-menu').click();
    await page.getByTestId('logout').click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto('/orders');
    await expect(page).toHaveURL(/\/login/);
  });
});
