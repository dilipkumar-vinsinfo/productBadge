// Every product in the store: GET {api_root_endpoint}/products?organization_id=..., page by page.
import { zohoRequest, ZohoError } from './zoho.js'
import { disconnect, getAccessToken, NotConnectedError } from './auth.js'

const PER_PAGE = 200 // Products API maximum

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
  throw new ZohoError(step, describe(code, body), raw)
}

// Keeps requesting pages until page_context.has_more_page is false
export async function fetchAllProducts(org, onProgress) {
  const all = []
  for (let page = 1; ; page++) {
    const data = await fetchPage(org, page)
    all.push(...(data.products || []))
    if (onProgress) onProgress(all.length)
    if (!(data.page_context && data.page_context.has_more_page)) return all
  }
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

// A Products API item in the shape the widget's cards use (see Product in types.ts)
export function toProduct(p, storeUrl, orgId, org) {
  const v = (p.variants && p.variants[0]) || {}
  const price = Number(p.min_rate != null ? p.min_rate : v.rate)
  const label = Number(v.label_rate != null ? v.label_rate : p.label_rate)
  const images = imageUrls(p, storeUrl, orgId, org)
  const [image = null, imageFallback] = images
  const stock = p.overall_stock != null ? p.overall_stock : v.stock_on_hand
  return {
    id: String(p.product_id),
    // Kept so badges saved per variant (by an earlier build) can move back to their product
    variantIds: (p.variants || []).map((x) => String(x.variant_id)).filter((x) => x && x !== 'undefined'),
    name: p.name || 'Untitled product',
    sku: v.sku || undefined,
    price: Number.isFinite(price) ? price : undefined,
    labelPrice: Number.isFinite(label) && label > 0 ? label : undefined,
    image,
    imageFallback,
    images,
    onSale: Number.isFinite(label) && Number.isFinite(price) && label > price,
    outOfStock: stock != null && Number(stock) <= 0,
    badges: [],
  }
}
