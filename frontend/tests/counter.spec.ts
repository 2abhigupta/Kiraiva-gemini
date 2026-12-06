import { expect, test } from '@playwright/test'

test('typed counter note flows through review, restock, invoice and revenue on mobile', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Sharma Kirana Store · Synthetic demo data')).toBeVisible()
  await page.evaluate(() => localStorage.setItem('kiraiva-language', 'en'))
  await page.reload()
  await page.goto('/#billing/new')
  await page.getByRole('button', { name: /try sample sale/i }).click()
  await expect(page.getByText('Limited fallback suggestions')).toBeVisible()
  await page.getByRole('button', { name: 'Approve and finalize' }).click()
  await expect(page.getByRole('heading', { name: 'Kiraiva invoice' })).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF' }).click()
  await expect((await download).suggestedFilename()).toMatch(/^kiraiva-invoice-\d+\.pdf$/)

  await page.getByRole('link', { name: 'Revenue' }).click()
  await page.getByRole('textbox', { name: 'Ask about your business' }).fill('Aaj kitni sales hui?')
  await page.getByRole('button', { name: 'Ask Kiraiva' }).click()
  await expect(page.getByRole('heading', { name: 'Business answer' })).toBeVisible()
  await expect(page.getByText(/Limited fallback · store ledger/)).toBeVisible()

  const note = {
    client_note_id: 'mobile-' + Date.now(),
    transcript: 'Aaj 5 log Maggi maangne aaye, stock khatam tha. Kal Soma didi ko 2 litre doodh chahiye.',
    language: 'hinglish',
  }
  await page.goto('/#home')
  await page.getByRole('button', { name: /^type note$/i }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('textarea').fill(note.transcript)
  await dialog.getByRole('button', { name: /review actions/i }).click()
  const productFields = dialog.getByRole('textbox', { name: 'Product', exact: true })
  await expect(productFields.nth(0)).toHaveValue('Maggi')
  await expect(productFields.nth(1)).toHaveValue('Milk')
  const saved = page.waitForResponse(response => response.url().endsWith('/notes/commit') && response.ok())
  await dialog.getByRole('button', { name: /save/i }).click()
  await saved
  await page.goto('/#restock')
  await expect(page.getByText('Maggi', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: /wholesaler|generate.*order/i })).toBeVisible()
})

test('denied microphone access leaves typed capture available', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('kiraiva-language', 'en')
    for (const key of ['SpeechRecognition', 'webkitSpeechRecognition']) {
      Object.defineProperty(window, key, { value: undefined, configurable: true })
    }
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')),
    })
  })
  await page.goto('/')
  await page.getByRole('button', { name: /start.*note|speak/i }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /record|microphone/i }).first().click()
  await expect(dialog.getByText(/couldn.t capture|mic.*unavailable/i)).toBeVisible()
  await expect(dialog.locator('textarea')).toBeEditable()
})
