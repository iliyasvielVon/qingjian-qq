# Markdown renderer notices

The browser asset in this repository is the unmodified UMD distribution from
[markdown-it 15.0.3](https://www.npmjs.com/package/markdown-it/v/15.0.3).
Its own [MIT license](../markdown-it-LICENSE.txt) applies along with the notices
below for the libraries included in the browser bundle. The argparse package is
used by the upstream command-line tool only.

- [entities 8.1.0 · entities-8.1.0-LICENSE](entities-8.1.0-LICENSE)
- [linkify-it 6.1.0 · linkify-it-6.1.0-LICENSE](linkify-it-6.1.0-LICENSE)
- [mdurl 2.1.0 · mdurl-2.1.0-LICENSE](mdurl-2.1.0-LICENSE)
- [punycode.js 2.3.1 · punycode.js-2.3.1-LICENSE-MIT.txt](punycode.js-2.3.1-LICENSE-MIT.txt)
- [uc.micro 3.0.0 · uc.micro-3.0.0-LICENSE.txt](uc.micro-3.0.0-LICENSE.txt)

The upstream [build lockfile](https://github.com/markdown-it/markdown-it/blob/a8c00d474ec9b304fad9b71c16d6fa8b4909279e/package-lock.json)
records the dependency versions. All tarballs were verified against their npm
SHA-512 integrity values and all bundled dependency tarballs were also matched
against that lockfile. The npm integrity value for markdown-it 15.0.3 is

```text
sha512-+Az7Ojz3iRGu8KYMvJ6xVhvrxP3eE+vEtJX75Ow88XBpcQNV/0lGX5ZynIIBftREo4DC2jsveAMDaeltmm8QvQ==
```

The SHA-256 of the extracted browser JavaScript is
`391f2aa638e75e6c7859d0a5c5650ef0956722a45998f17e05b83bc655778e1e`.
