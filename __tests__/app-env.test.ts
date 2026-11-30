import { describe, expect, it } from 'vitest'
import { appEnv, databaseEnvProblem, databaseNameFromUrl, isTestDatabaseName, storageEnvProblem } from '@/lib/env/app-env'

describe('test environment guard', () => {
  it('reads the database name from a URL', () => {
    expect(databaseNameFromUrl('postgresql://deed_test:pw@localhost:5432/deed_erp_test?schema=public')).toBe('deed_erp_test')
    expect(databaseNameFromUrl('postgres://u@h/deed_erp')).toBe('deed_erp')
    expect(databaseNameFromUrl('')).toBe('')
    expect(isTestDatabaseName('deed_erp_test')).toBe(true)
    expect(isTestDatabaseName('deed_erp')).toBe(false)
  })

  it('knows the test copy', () => {
    expect(appEnv({ APP_ENV: 'test' })).toBe('test')
    expect(appEnv({ NEXT_PUBLIC_APP_ENV: 'staging' })).toBe('test')
    expect(appEnv({})).toBe('live')
  })

  it('stops the test copy on a non-test database', () => {
    expect(databaseEnvProblem({ APP_ENV: 'test', DATABASE_URL: 'postgres://u@h/deed_erp' })).toMatch(/only runs on databases whose name ends in _test/)
    expect(databaseEnvProblem({ APP_ENV: 'test', DATABASE_URL: 'postgres://u@h/deed_erp_test' })).toBeNull()
  })

  it('stops a live build on the test database', () => {
    expect(databaseEnvProblem({ NODE_ENV: 'production', DATABASE_URL: 'postgres://u@h/deed_erp_test' })).toMatch(/live build/)
    expect(databaseEnvProblem({ NODE_ENV: 'production', DATABASE_URL: 'postgres://u@h/deed_erp' })).toBeNull()
    // A developer machine may use a throwaway database.
    expect(databaseEnvProblem({ NODE_ENV: 'development', DATABASE_URL: 'postgres://u@h/scratch_test' })).toBeNull()
  })

  it('checks every database address the app reads', () => {
    expect(databaseEnvProblem({ APP_ENV: 'test', DATABASE_URL: 'postgres://u@h/deed_erp_test', POSTGRES_URL: 'postgres://u@h/deed_erp' })).toMatch(/POSTGRES_URL points at "deed_erp"/)
    expect(databaseEnvProblem({ APP_ENV: 'test', DATABASE_URL: 'postgres://u@h/deed_erp_test', REPORTING_DATABASE_URL: 'postgres://u@h/deed_erp_test' })).toBeNull()
  })

  it('keeps the test copy out of the live file folders', () => {
    expect(storageEnvProblem({})).toBeNull()
    expect(storageEnvProblem({ APP_ENV: 'test' })).toMatch(/needs its own BLOB_STORE_DIR/)
    expect(storageEnvProblem({ APP_ENV: 'test', BLOB_STORE_DIR: '/var/lib/deed-erp/blobs' })).toMatch(/must have "test"/)
    expect(storageEnvProblem({ APP_ENV: 'test', BLOB_STORE_DIR: '/var/lib/deed-erp-test/blobs', UPLOADS_DIR: '/var/www/deed-erp/uploads' })).toMatch(/UPLOADS_DIR/)
    expect(storageEnvProblem({ APP_ENV: 'test', BLOB_STORE_DIR: '/var/lib/deed-erp-test/blobs', UPLOADS_DIR: '/var/lib/deed-erp-test/uploads' })).toBeNull()
  })
})
