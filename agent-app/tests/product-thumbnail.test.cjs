const assert = require("node:assert/strict");
const test = require("node:test");
const { component } = require("./helpers/component.cjs");

test("product thumbnails try the back image before showing a placeholder", () => {
  const screen = component("../src/components/products/ProductThumbnail.tsx", {
    __route: true,
    "@/utils/image": { sizedImage: (url, size) => `${url}?width=${size}` },
  });
  const props = {
    name: "Jeera",
    size: 48,
    images: { front: { url: "https://example.invalid/front.png" }, back: { url: "https://example.invalid/back.png" } },
  };
  const front = screen.render(props);
  assert.equal(front.props.source.uri, "https://example.invalid/front.png?width=48");
  front.props.onError();
  const back = screen.render(props);
  assert.equal(back.props.source.uri, "https://example.invalid/back.png?width=48");
  back.props.onError();
  assert.equal(screen.render(props).props.accessibilityLabel, "Jeera image unavailable");
});
