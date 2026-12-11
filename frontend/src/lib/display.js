/**
 * Small display helpers shared across views.
 */

/**
 * "<Shopify product> · <variant>" when the row's own title is only the variant
 * ("White", "$4,100"), else the title. The API sends parentTitle only when it
 * adds something.
 */
export function productName(title, parentTitle) {
  if (!title) return parentTitle || ''
  return parentTitle ? `${parentTitle} · ${title}` : title
}

const MARKETPLACE_NAMES = {
  SHOPIFY: 'Shopify',
  EBAY: 'eBay',
  REVERB: 'Reverb',
  GEAR_EXCHANGE: 'Gear Exchange',
}

export function marketplaceName(type) {
  return MARKETPLACE_NAMES[type] || type || ''
}

/** LISTING_UPDATE → "Listing update"; DEAD_LETTERED → "Dead lettered". */
export function humanize(value) {
  if (!value) return ''
  const s = String(value).toLowerCase().replace(/_/g, ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** The public page of a live listing, or null when it cannot be built. */
export function listingUrl(listing) {
  const id = listing?.externalListingId
  const meta = listing?.marketplaceMetadata || {}
  switch (listing?.marketplaceType) {
    case 'EBAY':
      return id ? `https://www.ebay.com/itm/${id}` : null
    case 'REVERB':
      return meta.listing_url || (id ? `https://reverb.com/item/${id}` : null)
    case 'GEAR_EXCHANGE':
      return id ? `https://www.sweetwater.com/used/listings/${id}` : null
    default:
      return null
  }
}

/**
 * Sanitises Shopify description HTML for v-html: keeps formatting tags and
 * links, drops scripts, styles, iframes, event handlers and javascript: URLs.
 */
const ALLOWED_TAGS = new Set([
  'P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'UL', 'OL', 'LI', 'A', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'BLOCKQUOTE', 'SPAN', 'DIV', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'HR', 'SMALL', 'SUB', 'SUP', 'CODE', 'PRE',
])

export function safeHtml(html) {
  if (!html) return ''
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html')
  const root = doc.body.firstElementChild

  const clean = (node) => {
    for (const child of [...node.children]) {
      if (!ALLOWED_TAGS.has(child.tagName)) {
        // Unwrap unknown-but-harmless tags; drop dangerous ones with content.
        if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'INPUT', 'TEXTAREA', 'BUTTON', 'svg', 'SVG', 'MATH'].includes(child.tagName)) {
          child.remove()
          continue
        }
        clean(child)
        child.replaceWith(...child.childNodes)
        continue
      }
      for (const attr of [...child.attributes]) {
        const keep = child.tagName === 'A' && attr.name === 'href' && /^(https?:|mailto:)/i.test(attr.value.trim())
        if (!keep) child.removeAttribute(attr.name)
      }
      if (child.tagName === 'A') {
        child.setAttribute('target', '_blank')
        child.setAttribute('rel', 'noopener noreferrer')
      }
      clean(child)
    }
  }

  clean(root)
  return root.innerHTML
}
