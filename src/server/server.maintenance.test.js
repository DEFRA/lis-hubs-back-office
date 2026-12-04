import { HUB_AUTH_STRATEGY } from '@defra/lis-hubs-infra-access/authentication'
import { PERMISSIONS } from '@defra/lis-hubs-infra-access/authorization'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi
} from 'vitest'

import { config } from '#config/config.js'
import * as cattleHomeBe4FeClient from '#server/common/helpers/cattle-home-be4fe-client.js'

vi.mock('#server/common/helpers/cattle-home-be4fe-client.js')

const mocks = {
  searchHoldings: vi.mocked(cattleHomeBe4FeClient.searchHoldings)
}

function holdingsPage(cphs, totalCount = cphs.length) {
  return {
    count: cphs.length,
    total_count: totalCount,
    items: cphs.map((cph) => ({
      cph,
      name: null,
      holding_type: null,
      address: ['Oakfield Farm', 'Lavendon', 'MK1 1AB'],
      keeper_name: null
    })),
    page: 1,
    page_size: 25,
    total_pages: Math.ceil(totalCount / 25),
    has_next_page: totalCount > 25,
    has_previous_page: false
  }
}

function hubAuth(permissions) {
  return {
    strategy: HUB_AUTH_STRATEGY,
    credentials: {
      user: {
        sub: 'user-1',
        statements: [{ role: 'test', cphs: '*', permissions }]
      },
      authorizedSpecies: []
    }
  }
}

describe('#backOfficeServer scheduled maintenance', () => {
  const originalLogFormat = process.env.LOG_FORMAT
  let createServer
  let server

  beforeAll(async () => {
    mocks.searchHoldings.mockResolvedValue(holdingsPage([]))
    process.env.LOG_FORMAT = 'pretty'
    ;({ createServer } = await import('./server.js'))
    server = await createServer()
    await server.initialize()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  afterAll(async () => {
    if (server) {
      await server.stop({ timeout: 0 })
    }

    if (originalLogFormat === undefined) {
      delete process.env.LOG_FORMAT
    } else {
      process.env.LOG_FORMAT = originalLogFormat
    }
  })

  describe('in maintenance', () => {
    let maintenanceServer

    beforeAll(async () => {
      config.set('maintenance.enabled', true)
      config.set('maintenance.availableFrom', '2026-11-19T09:00')
      maintenanceServer = await createServer()
      await maintenanceServer.initialize()
    })

    afterAll(async () => {
      config.set('maintenance.enabled', false)
      config.set('maintenance.availableFrom', '')
      await maintenanceServer?.stop({ timeout: 0 })
    })

    test('Should answer pages with the service unavailable page', async () => {
      // Arrange
      const request = {
        method: 'GET',
        url: '/holdings',
        auth: hubAuth([PERMISSIONS.backOffice])
      }

      // Act
      const response = await maintenanceServer.inject(request)

      // Assert
      expect(response.statusCode).toBe(503)
      expect(response.payload).toContain('Sorry, the service is unavailable')
      expect(response.payload).toContain('9am on Thursday 19 November 2026')
      expect(response.headers['retry-after']).toBeDefined()
      expect(mocks.searchHoldings).not.toHaveBeenCalled()
    })

    test('Should keep the health check up', async () => {
      // Arrange
      const request = {
        method: 'GET',
        url: '/health'
      }

      // Act
      const response = await maintenanceServer.inject(request)

      // Assert
      expect(response.statusCode).toBe(200)
    })
  })

  test('Should say the service will be available later when maintenance is enabled with no time', async () => {
    // Arrange
    config.set('maintenance.enabled', true)
    config.set('maintenance.availableFrom', '')
    const maintenanceServer = await createServer()
    await maintenanceServer.initialize()

    // Act
    const response = await maintenanceServer.inject({
      method: 'GET',
      url: '/holdings',
      auth: hubAuth([PERMISSIONS.backOffice])
    })
    await maintenanceServer.stop({ timeout: 0 })
    config.set('maintenance.enabled', false)

    // Assert
    expect(response.statusCode).toBe(503)
    expect(response.payload).toContain(
      'You will be able to use the service later.'
    )
    expect(mocks.searchHoldings).not.toHaveBeenCalled()
  })

  test('Should serve pages as normal when only the time is set', async () => {
    // Arrange
    config.set('maintenance.enabled', false)
    config.set('maintenance.availableFrom', '2026-11-19T09:00')
    const normalServer = await createServer()
    await normalServer.initialize()

    // Act
    const response = await normalServer.inject({
      method: 'GET',
      url: '/holdings',
      auth: hubAuth([PERMISSIONS.backOffice])
    })
    await normalServer.stop({ timeout: 0 })
    config.set('maintenance.availableFrom', '')

    // Assert
    expect(response.statusCode).toBe(200)
    expect(response.payload).not.toContain('Sorry, the service is unavailable')
    expect(response.headers['retry-after']).toBeUndefined()
  })

  test('Should not answer with the service unavailable page when not in maintenance', async () => {
    // Arrange
    const request = {
      method: 'GET',
      url: '/holdings',
      auth: hubAuth([PERMISSIONS.backOffice])
    }

    // Act
    const response = await server.inject(request)

    // Assert
    expect(response.statusCode).toBe(200)
    expect(response.payload).not.toContain('Sorry, the service is unavailable')
    expect(response.headers['retry-after']).toBeUndefined()
  })
})
