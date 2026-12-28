// Shows a Wikipedia article in the panel, saying first where it comes from
import { articleLink } from './article.js'

const make = (tag, props = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), props)
  element.append(...children)
  return element
}
const outside = (href, textContent) => make('a', { href, textContent, target: '_blank', rel: 'noopener' })

/** The elements for the panel. onTopic(title) is called for a link to another article. */
export function articleView({ title, blocks, lead: photo }, { onTopic, lead = false }) {
  const powered = make('div', { className: 'powered' }, make('b', { textContent: 'W', ariaHidden: 'true' }),
    make('strong', { textContent: 'Powered by Wikipedia' }),
    make('span', {}, 'Tap any underlined topic to go deeper. ', outside(articleLink(title), 'See the original'), ', ', outside('https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA'), '.'))

  const words = (parts) => parts.map((part) => {
    if (typeof part === 'string') return part
    const [text, topic] = part
    const link = make('a', { href: articleLink(topic), textContent: text })
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return // a new tab goes to Wikipedia itself
      event.preventDefault()
      onTopic(topic)
    })
    return link
  })
  const picture = (block) => {
    const image = make('img', { src: block.src, alt: '', loading: 'lazy', width: block.width, height: block.height })
    const figure = make('figure', {}, image, make('figcaption', {}, ...words(block.parts)))
    image.addEventListener('error', () => figure.remove())
    return figure
  }

  const text = make('div', { className: 'article' })
  if (lead && photo) text.append(picture({ ...photo, parts: [] }))
  let list
  for (const block of blocks) {
    if (block.type === 'li') {
      if (!list) text.append(list = make('ul'))
      list.append(make('li', {}, ...words(block.parts)))
      continue
    }
    list = null
    if (block.type === 'photo') text.append(picture(block))
    else if (block.parts) text.append(make(block.type === 'quote' ? 'blockquote' : 'p', {}, ...words(block.parts)))
    else text.append(make(block.type, { textContent: block.text }))
  }
  return [powered, text]
}
