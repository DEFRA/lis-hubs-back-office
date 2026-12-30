/** @import { Request, ResponseObject, ResponseToolkit } from '@hapi/hapi' */

import { getMountPath } from '@defra/lis-hubs-infra-registry'
import Joi from 'joi'

import { copy } from '#server/copy/index.js'
import { PAGE_SIZE, searchHoldings } from '#server/services/holdings.js'

const badRequest = 400

const noMatches = { items: [], total_count: 0, total_pages: 0, page: 1 }

export const holdingsQuerySchema = Joi.object({
  search: Joi.string().trim().allow(''),
  page: Joi.number().integer().min(1).default(1).failover(1)
}).prefs({ stripUnknown: true })

export const holdingsController = {
  options: {
    validate: {
      query: holdingsQuerySchema
    }
  },
  /**
   * Renders the holdings search results page.
   * @param {Request} request - The Hapi request
   * @param {ResponseToolkit} h - The Hapi response toolkit
   * @returns {Promise<ResponseObject>} The holdings view response
   */
  async handler(request, h) {
    const search = request.query.search ?? ''
    const searched = search !== ''
    const {
      items,
      total_count: total,
      total_pages: totalPages,
      page
    } = searched
      ? await findPage({ search, page: request.query.page })
      : noMatches

    const pageCount = Math.max(1, totalPages)

    return h.view('holdings/holdings', {
      pageTitle: buildPageTitle({ search, total, page, pageCount }),
      search,
      searched,
      results: items.map(toRow),
      total,
      pagination:
        total === 0
          ? null
          : {
              currentPage: page,
              totalPages: pageCount,
              totalItems: total,
              itemsPerPage: PAGE_SIZE
            }
    })
  }
}

function buildPageTitle({ search, total, page, pageCount }) {
  // LRS-1020 Page {page} of {pages}
  const position =
    pageCount > 1 ? `${copy('LRS-1020', { page, pages: pageCount })} - ` : ''
  // LRS-1019 {total, plural, one {{total} result} other {{total} results}} for...
  const results = search ? `${copy('LRS-1019', { total, search })} - ` : ''

  // LRS-1004 Find a holding
  return `${position}${results}${copy('LRS-1004')}`
}

async function findPage({ search, page }) {
  let result
  try {
    result = await searchHoldings({ search, page, pageSize: PAGE_SIZE })
  } catch (error) {
    // The BE4FE rejects terms it cannot search on (e.g. punctuation only);
    // for the user that is simply a search with no matches.
    if (error.statusCode === badRequest) {
      return noMatches
    }
    throw error
  }

  if (result.total_count === 0) {
    return { ...result, page: 1 }
  }

  const lastPage = Math.max(1, result.total_pages)

  if (page <= lastPage) {
    return { ...result, page }
  }

  const lastPageResult = await searchHoldings({
    search,
    page: lastPage,
    pageSize: PAGE_SIZE
  })

  return { ...lastPageResult, page: lastPage }
}

function toRow({ cph, address, active }) {
  return {
    cph,
    href: getMountPath('cattle-home', 'holding', { cph }),
    location: (address ?? []).filter(Boolean).join(', '),
    // LRS-1021 Active
    // LRS-1022 Inactive
    status: active === false ? copy('LRS-1022') : copy('LRS-1021')
  }
}
