// Pinned, known-good contract addresses for the aggregator bridge routes. Generated from the providers' own
// published chain lists (Relay /chains, LI.FI /chains) and kept here so a route is only offered through a contract
// FlowFi itself has recorded, never one a server could introduce on its own. At runtime the live list is still read
// and intersected with these sets: an address here and in the live list is used; an address only in the live list is
// left out (the route simply isn't offered) and logged, so a genuine provider rotation is noticed and added here.
// Addresses are lowercased. When a provider publishes a new contract, the runtime cross-check logs it to the console;
// add it here so that route is offered again.

// Relay's own infrastructure contracts across every chain it lists (router, approval proxy, depository, receiver,
// and their versions). Solver wallets are deliberately not included: a user transaction never targets one.
export const RELAY_PINNED_TARGETS: ReadonlySet<string> = new Set([
  "0x00000000aa467eba42a3d604b3d74d63b2b6c6cb",
  "0x0729e2a4716d9f7dd17858d5d504426d228697f7",
  "0x3ba7435c259b7a31afb387e6fce9ee22d780644a",
  "0x47eb64e17a6d2fd559b608695e6d308cced918dd",
  "0x4cd00e387622c35bddb9b4c962c136462338bc31",
  "0x5567954cd026cebfe486062cb75848e0f1c12e58",
  "0x59916da825d2d2ec1bf878d71c88826f6633ecca",
  "0x6328ea02d28131e58b28e55c6258258a30d90e05",
  "0x66cf0aace1b4e562593bec10ec7868fba9932224",
  "0x787ff2840f10e23b79388e29377d4a16e223cd89",
  "0x7f4babd2c7d35221e72ab67ea72cba99573a0089",
  "0x8754bc615047de01228a7527b712806a71a8dc9a",
  "0x9ef6d3c2f60d7b9008d74cab1fc0f899c957c819",
  "0x9ff28846cd0640ba4aac04d3ebbe651cac5fe609",
  "0xa06e1351e2fd2d45b5d35633ca7ecf328684a109",
  "0xa5f565650890fba1824ee0f21ebbbf660a179934",
  "0xac4615ffec9dbf5efe28db0f98f0011e6df0dabd",
  "0xb4528b01af9c92f49435f88890a82b0b0ce90479",
  "0xb92fe925dc43a0ecde6c8b1a2709c170ec4fff4f",
  "0xbf05bdaff9b80cf511f89069410af2d7b1897471",
  "0xc56043daac3a26ad451abc7610f04f53cc4412e5",
  "0xccc88a9d1b4ed6b0eaba998850414b24f1c315be",
  "0xd71e5c1d217d12855b37fe60299273aad91d6cec",
  "0xe4dfbd5e6784db1058124e2c87554c0591f0fb7b",
  "0xebd1e414ebb98522cfd932104ba41fac10a4ef35",
  "0xf17902d51fdff7bf50aacc78d6bb399baf88b479",
  "0xf366da269047a06a7275a933c6d653409bd6de5e",
]);

// Wrapped-native tokens (WETH and the like) Relay lists, for the same-chain wrap / unwrap path.
export const RELAY_PINNED_WRAPPED: ReadonlySet<string> = new Set([
  "0x039e2fb66102314ce7b64ce5ce3e5183bc94ad38",
  "0x0bd7d308f8e1639fab988df18a8011f41eacad73",
  "0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270",
  "0x3bd359c1119da7da1d913d1c4d2b7c461115433a",
  "0x4200000000000000000000000000000000000006",
  "0x48b62137edfa95a428d35c09e44256a739f6b557",
  "0x5300000000000000000000000000000000000004",
  "0x5555555555555555555555555555555555555555",
  "0x5aea5775959fbc2557cc8789bc1bf90a239d9a91",
  "0x5c7f8a570d578ed84e63fdfa7b1ee72deae1ae23",
  "0x6100e367285b01f48d07953803a2d8dca5d19873",
  "0x6969696969696969696969696969696969696969",
  "0x82af49447d8a07e3bd95bd0d56f35241523fbab1",
  "0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7",
  "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c",
  "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
  "0xd3bf53dac106a0290b0483ecbc89d40fcc961f3e",
  "0xdeaddeaddeaddeaddeaddeaddeaddeaddead0000",
  "0xe514d9deb7966c8be0ca922de8a064264ea6bcd4",
  "0xe5d7c2a44ffddf6b295a15c148167daaaf5cf34f",
  "0xea237441c92cae6fc17caaf9a7acb3f953be4bd1",
  "0xee7d8bcfb72bc1880d0cf19822eb0a2e6577ab62",
]);

// Relay's deposit program and vault on Solana, and its deposit address on Bitcoin (base58 / bech32, case kept).
export const RELAY_PINNED_OTHER: ReadonlySet<string> = new Set([
  "7uTT8Xi5RWXzy7h9XL244GRgEycDYDhLjr3ZyNdXi8pZ",
  "99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2",
  "bc1qzmtn0q92ayejt2hpffvlktcpmyy7vvsd06sefu",
]);

// LI.FI's diamond addresses. Used as a positive "recipient verified" signal and a rotation cross-check, not as a gate:
// a swap/bridge is still offered through LI.FI when its diamond isn't listed here (the amount cap and approval check
// still apply), so adding a chain never silently drops LI.FI routes.
export const LIFI_PINNED_DIAMONDS: ReadonlySet<string> = new Set([
  "0x026f252016a7c47cdef1f05a3fc9e20c92a49c37",
  "0x055d4612ec74ad799c6cb4df72c0ab8dbdbcbafa",
  "0x0a0758d937d1059c356d4714e57f5df0239bce1a",
  "0x0bc413cae89c5b3ba3aa87fb98dca23425e1828f",
  "0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae",
  "0x1255d17c1bc2f764d087536410879f2d0d8772fd",
  "0x198fc70dfe05e755c81e54bd67bff3f729344b9b",
  "0x213a83c67e1fc0334ef684571abcb820708a6536",
  "0x24ca98fb6972f5ee05f0db00595c7f68d9fafd68",
  "0x24e6da91aa4a8fee2447f542c92e006243bd6dc5",
  "0x2cacae8e22418e65dcf7651c67aebe6288eb8243",
  "0x2dea447e7dc6cd2f10b31bf10dcb30f87e838417",
  "0x2ec99f867e78445148974c36588805653f119787",
  "0x341e94069f53234fe6dabef707ad424830525715",
  "0x452cf1b8597e6319cd21abd847312bf17e26d8d1",
  "0x56cf96c96de62ae10f460c81c9e731003117f445",
  "0x6f5c8bb0c5fe4eceac40ee1c238eab6bbb29761c",
  "0x816fc6eee47e3157a666827a0c06205294c81770",
  "0x864b314d4c5a0399368609581d3e8933a63b9232",
  "0x977474593c982cfa8b197cae302e6d01f789435b",
  "0xa4072583658fae592a3506a42431cb6316a8d40b",
  "0xa7cd44521903c65915648385e3fe881e49171582",
  "0xb477751b76cf82d00a686a1232f5fcd772414af3",
  "0xc59fe32c9549e3e8b5dccdabc45bd287bd5ba2bc",
  "0xde1e598b81620773454588b85d6b5d4eec32573e",
  "0xecec3970ca674278da8d9b1c484acaf6b20181f5",
  "0xf7ab42d00d2399f8a4fba2f15466be40709fe307",
  "0xf909c4ae16622898b885b89d7f839e0244851c66",
  "0xff70f4a1d11995621854f3692acf286d8acd04b2",
]);
