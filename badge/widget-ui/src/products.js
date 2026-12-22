// Every product in the store: GET {api_root_endpoint}/products?organization_id=..., page by page.
import { zohoRequest, ZohoError } from './zoho.js'
import { kindOfAnswer } from './errors.js'
import { disconnect, getAccessToken, NotConnectedError } from './auth.js'

const PER_PAGE = 200 // Products API maximum
const MAX_PAGES = 100 // 20,000 products: far past any store this is for, so the loop always ends

function describe(code, body) {
  if (code === 3028) return 'Zoho refused the call (3028 ISC_UNSCOPED_SERVICE).'
  if (code === 57 || code === 14) return 'Zoho did not accept the access token, even after renewing it.'
  const message = body && (body.message || body.errorMessage)
  return message ? `${message}${code != null ? ` (code ${code})` : ''}` : 'Zoho returned an unexpected answer.'
}

async function fetchPage(org, page, retried = false) {
  const token = await getAccessToken(org, { force: retried })
  const step = `Products API, page ${page}`
  const { status, body, raw } = await zohoRequest(
    {
      url: `${org.api_root_endpoint}/products`,
      method: 'GET',
      url_query: [
        { key: 'organization_id', value: String(org.organization_id) },
        { key: 'page', value: String(page) },
        { key: 'per_page', value: String(PER_PAGE) },
      ],
      header: [{ key: 'Authorization', value: `Zoho-oauthtoken ${token}` }],
    },
    step,
  )
  if (body && body.code === 0) return body

  const code = body && (body.code != null ? body.code : body.CODE)
  // Approved by a Zoho account that isn't a member of this store: drop it and ask for the right admin
  if (code === 6041) {
    await disconnect(org)
    throw new NotConnectedError("The Zoho account that approved isn't a member of this store. Click Connect and sign in as this store's admin.")
  }
  // Token rejected (expired early or revoked): renew once and try the same page again
  if (!retried && (status === 401 || code === 57 || code === 14)) return fetchPage(org, page, true)
  throw new ZohoError(step, describe(code, body), raw, kindOfAnswer(status, body))
}

/**
 * Requests pages until page_context.has_more_page is false. Answers { products, problem }:
 * - a page that fails, isn't a product list or only repeats earlier products stops the loop, and `problem` says why.
 *   The products read so far are still returned, for viewing only (the caller must not treat them as the whole store).
 * - a first page that fails is thrown, as there is nothing to show.
 * - `cancelled()` is asked before and after every page: a newer load or a closed screen stops this one (answers null).
 */
export async function fetchAllProducts(org, onProgress, cancelled = () => false) {
  const byId = new Map()
  const partial = (problem) => ({ products: [...byId.values()], problem })
  for (let page = 1; page <= MAX_PAGES; page++) {
    if (cancelled()) return null
    const step = `Products API, page ${page}`
    let data
    try {
      data = await fetchPage(org, page)
      if (!Array.isArray(data.products)) throw new ZohoError(step, 'Zoho answered without a product list.', data, 'server')
    } catch (err) {
      if (page === 1 || (err && err.notConnected)) throw err
      return partial(err)
    }
    if (cancelled()) return null
    const before = byId.size
    for (const p of data.products) if (p && p.product_id != null) byId.set(String(p.product_id), p)
    if (onProgress) onProgress(byId.size)
    if (!(data.page_context && data.page_context.has_more_page)) return partial(null)
    if (byId.size === before) return partial(new ZohoError(step, 'Zoho sent the same page again instead of the next one.', data.page_context, 'server'))
  }
  return partial(new ZohoError('Products API', `Only the first ${MAX_PAGES * PER_PAGE} products can be loaded.`, null, 'validation'))
}

// "mystore.zohoecommerce.in" or "https://www.mystore.com/" -> "https://mystore.zohoecommerce.in"
export function toStoreUrl(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  try {
    return `https://${new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname}`
  } catch {
    return ''
  }
}

// Zoho's default store address, demo-<org id>.zohoecommerce.<region>, for when the organization has no store_url
export function defaultStoreUrl(org) {
  try {
    const host = new URL(org.api_root_endpoint).hostname // www.zohoapis.in
    const region = host.startsWith('www.zohoapis.') ? host.slice('www.zohoapis.'.length) : 'com'
    return `https://demo-${org.organization_id}.zohoecommerce.${region}`
  } catch {
    return ''
  }
}

// Zoho's image servers for store product pictures (need only the organization id, not the store address).
// Each data center has its own: India stores use lyra, US (.com) stores use orion. The store's own region is
// tried first, then the others, so a wrong guess still finds the picture.
const IMAGE_HOSTS = {
  in: 'https://lyra.zohoecommerce.com',
  com: 'https://orion.zohoecommerce.com',
}

function imageHostsFor(org) {
  let region = 'com'
  try {
    const host = new URL(org && org.api_root_endpoint).hostname // www.zohoapis.in / www.zohoapis.com
    if (host.startsWith('www.zohoapis.')) region = host.slice('www.zohoapis.'.length)
  } catch {
    /* unknown: start with .com */
  }
  const first = IMAGE_HOSTS[region]
  return [first, ...Object.values(IMAGE_HOSTS).filter((h) => h !== first)].filter(Boolean)
}

// File name of the product's main picture ("BS.jpg"), wherever this API version puts it
function imageFileName(p) {
  const doc = (p.documents && p.documents[0]) || {}
  const v = (p.variants && p.variants[0]) || {}
  const vdoc = (v.documents && v.documents[0]) || {}
  return p.document_name || doc.file_name || doc.document_name || p.image_name || v.document_name || vdoc.file_name || ''
}

// The API gives only the picture's file name. Zoho serves it, smallest first:
//   https://lyra.zohoecommerce.com/<org id>/product-images/<product id>-<name>-w320.webp   (and the original)
//   <store>/product-images/<product id>-<name>-w320.webp                                   (and the original)
// Tried in order until one loads; none (no picture) -> the card shows the name's first letter.
export function imageUrls(product, storeUrl, orgId, org) {
  const file = imageFileName(product)
  if (!file) return []
  const stem = encodeURIComponent(file.replace(/\.[^.]+$/, ''))
  const name = encodeURIComponent(file)
  const id = product.product_id
  const urls = []
  if (orgId) {
    for (const host of imageHostsFor(org)) {
      urls.push(`${host}/${orgId}/product-images/${id}-${stem}-w320.webp`)
      urls.push(`${host}/${orgId}/product-images/${id}-${name}`)
    }
  }
  const stores = [storeUrl, org ? defaultStoreUrl(org) : ''].filter((u, i, all) => u && all.indexOf(u) === i)
  for (const store of stores) {
    urls.push(`${store}/product-images/${id}-${stem}-w320.webp`)
    urls.push(`${store}/product-images/${id}-${name}`)
  }
  return urls
}

const numbers = (list) => list.filter((n) => n != null && n !== '').map(Number).filter(Number.isFinite)

/**
 * One price and stock rule for every product, whatever its variants:
 * - price: the product's own lowest price (min_rate); without it, the lowest variant price
 * - "was" price: of the variant sold at that price, so both prices belong to the same variant
 * - out of stock: the product's overall_stock is 0; without it, only when every variant reports stock and all are 0
 *   (a variant without a stock figure isn't tracked, so it can be sold)
 */
function priceAndStock(p) {
  const variants = Array.isArray(p.variants) ? p.variants : []
  const rates = numbers(variants.map((v) => v.rate))
  const own = numbers([p.min_rate])[0]
  const price = own !== undefined ? own : rates.length ? Math.min(...rates) : numbers([p.rate])[0]
  const cheapest = variants.find((v) => Number(v.rate) === price) || variants[0] || {}
  const label = numbers([cheapest.label_rate, p.label_rate]).find((n) => n > 0)

  const overall = numbers([p.overall_stock])[0]
  const stocks = numbers(variants.map((v) => v.stock_on_hand))
  const outOfStock =
    overall !== undefined ? overall <= 0 : variants.length > 0 && stocks.length === variants.length && stocks.every((n) => n <= 0)
  return { price, label, outOfStock }
}

// A Products API item in the shape the widget's cards use (see Product in types.ts)
export function toProduct(p, storeUrl, orgId, org) {
  const { price, label, outOfStock } = priceAndStock(p)
  const skus = (p.variants || []).map((x) => x.sku).filter(Boolean)
  const images = imageUrls(p, storeUrl, orgId, org)
  const [image = null, imageFallback] = images
  return {
    id: String(p.product_id),
    // Kept so badges saved per variant (by an earlier build) can move back to their product
    variantIds: (p.variants || []).map((x) => String(x.variant_id)).filter((x) => x && x !== 'undefined'),
    name: p.name || 'Untitled product',
    // Every variant's SKU, so searching any of them finds the product
    sku: skus.join(' ') || undefined,
    price,
    labelPrice: label,
    image,
    imageFallback,
    images,
    onSale: label !== undefined && price !== undefined && label > price,
    outOfStock,
    badges: [],
  }
}
