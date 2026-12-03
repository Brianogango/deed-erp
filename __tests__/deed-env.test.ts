import { afterEach, describe, expect, it } from 'vitest'
import { isTestErp, testDatabaseProblem, testMessageBlock } from '@/lib/deed-env'

const saved = { ...process.env }
afterEach(() => { process.env = { ...saved } })

describe('test ERP: messages', () => {
  it('never blocks anything on the live ERP', () => {
    delete process.env.DEED_ENV; delete process.env.NEXT_PUBLIC_DEED_ENV
    expect(isTestErp()).toBe(false)
    expect(testMessageBlock('+254712345678')).toBeNull()
    expect(testMessageBlock(['someone@customer.co.ke'])).toBeNull()
  })

  it('blocks every recipient not on the allow list, in any phone format', () => {
    process.env.DEED_ENV = 'test'
    process.env.TEST_MESSAGES_ALLOWED_TO = '0712 345 678, Me@Deed.co.ke'
    expect(testMessageBlock('+254712345678')).toBeNull()
    expect(testMessageBlock('254712345678')).toBeNull()
    expect(testMessageBlock('me@deed.co.ke')).toBeNull()
    expect(testMessageBlock('+254700000001')).toMatch(/not sent/)
    expect(testMessageBlock(['me@deed.co.ke', 'customer@x.com'])).toMatch(/customer@x.com/)
    expect(testMessageBlock('')).toMatch(/no recipient/)
  })

  it('blocks everyone when the allow list is empty', () => {
    process.env.DEED_ENV = 'test'
    delete process.env.TEST_MESSAGES_ALLOWED_TO
    expect(testMessageBlock('+254712345678')).toMatch(/not sent/)
  })
})

describe('test ERP: database', () => {
  it('is fine on the live ERP and with test databases', () => {
    expect(testDatabaseProblem({ DATABASE_URL: 'postgresql://u:p@localhost/deed_erp' })).toBeNull()
    expect(testDatabaseProblem({ DEED_ENV: 'test', DATABASE_URL: 'postgresql://u:p@localhost/deed_erp_test?sslmode=disable' })).toBeNull()
  })

  it('refuses a test ERP pointed at any non-test database, including one set outside .env', () => {
    expect(testDatabaseProblem({ DEED_ENV: 'test', DATABASE_URL: 'postgresql://u:p@localhost/deed_erp' })).toMatch(/not a test database/)
    expect(testDatabaseProblem({ DEED_ENV: 'test', DATABASE_URL: 'postgresql://u:p@localhost/deed_erp_test', POSTGRES_URL: 'postgresql://u:p@localhost/deed_erp' }))
      .toMatch(/POSTGRES_URL/)
    expect(testDatabaseProblem({ DEED_ENV: 'test' })).toMatch(/no database/)
  })
})
