# Changelog

## [1.0.3](https://github.com/bryznb7/Journal/compare/v1.0.2...v1.0.3) (2026-12-25)


### Bug Fixes

* **backup:** back up media, encrypt the second copy and expire old ones on Windows ([4ba65f8](https://github.com/bryznb7/Journal/commit/4ba65f8e8cd0520df597f9a24cd2d6f33023a10d)), refs [#164](https://github.com/bryznb7/Journal/issues/164)
* **backup:** back up photos and audio on Windows, encrypt the second copy and expire old ones ([1a9df73](https://github.com/bryznb7/Journal/commit/1a9df737a67e7bb04ac943395ee9b3aa27c4dcf1))
* **backup:** keep media safe when a Windows backup is cut short or photos go missing ([3539d31](https://github.com/bryznb7/Journal/commit/3539d313a217855dcd35c8ee926f0fbe56ff6515)), refs [#164](https://github.com/bryznb7/Journal/issues/164)

## [1.0.2](https://github.com/bryznb7/Journal/compare/v1.0.1...v1.0.2) (2026-12-24)


### Bug Fixes

* **deps:** bump golang.org/x/crypto from 0.60.0 to 0.62.0 in /apps/api in the go-modules group ([be5f8aa](https://github.com/bryznb7/Journal/commit/be5f8aa531ca85d3dea312778ab951d79dae35b0))
* **deps:** Bump the npm-packages group across 1 directory with 6 updates ([c9d506e](https://github.com/bryznb7/Journal/commit/c9d506e61b61bd6fe15be7a23e274fe9d8d3bc9a))
* **deps:** run the web image and CI on Node 26.15.1 ([41bdb02](https://github.com/bryznb7/Journal/commit/41bdb02329d5151e5dd1057dd9e6b44809a2e676))
* **deps:** run the web image and CI on Node 26.15.1 ([137c193](https://github.com/bryznb7/Journal/commit/137c1933fd6c8252ba4b2223b30498c55beae7c1))
* **web:** say "No matches" outside the empty search results list ([e427e4e](https://github.com/bryznb7/Journal/commit/e427e4ea722982acd380ff088ceb64ddf4bbd378)), refs [#125](https://github.com/bryznb7/Journal/issues/125)

## [1.0.1](https://github.com/bryznb7/Journal/compare/v1.0.0...v1.0.1) (2026-12-24)


### Bug Fixes

* **api:** purge old reminder records after reminders are turned off ([18eb645](https://github.com/bryznb7/Journal/commit/18eb645e4e0e1012f38fd818b6b7ca518d060f3a))
* correct the statements the review found inaccurate ([31192ea](https://github.com/bryznb7/Journal/commit/31192eaba4147721b043ac8cb82196ce133f6a28))
* make the personal data statements match the code ([1ae62fc](https://github.com/bryznb7/Journal/commit/1ae62fcc26a314b19788151e5b33d40d73786444))
* **web:** keep a settings choice made just before leaving ([eb6e67c](https://github.com/bryznb7/Journal/commit/eb6e67ceaf151b85115d3b1149408e3baca58fe9))
* **web:** keep a settings choice made just before leaving ([7b1e0c9](https://github.com/bryznb7/Journal/commit/7b1e0c9393a12e2fd9f0cc03c550264f8663a44e)), refs [#128](https://github.com/bryznb7/Journal/issues/128)
* **web:** keep the saving mark when leaving cuts a save off ([29f1d35](https://github.com/bryznb7/Journal/commit/29f1d35dd8040548154a84ca73d945ed21ecb29d)), refs [#128](https://github.com/bryznb7/Journal/issues/128)
* **web:** make the privacy, deletion and Play texts match the code ([56cdee9](https://github.com/bryznb7/Journal/commit/56cdee9ff4a237341371e7476b82b67b9e3dcb58))
* **web:** repair a late settings save and keep a saving birth date ([5b26863](https://github.com/bryznb7/Journal/commit/5b2686318f801a6a10e25b36fb28d798791d4eb4)), refs [#128](https://github.com/bryznb7/Journal/issues/128)

## 1.0.0 (2026-12-23)


### Features

* **deploy:** release with release-please and deploy registry images by digest ([3f347fa](https://github.com/bryznb7/Journal/commit/3f347fa978ea7787ec6ffdef23c077fde21f1b7a))
* **deploy:** run the release images from the registry by digest ([918d9a3](https://github.com/bryznb7/Journal/commit/918d9a3b7fb857ed8ccfe95996b3e665b0052cc1))
* **web:** publish a security contact at /.well-known/security.txt ([401a697](https://github.com/bryznb7/Journal/commit/401a6975690e99e6b9ffa9f7d5e3d28f6433b7ba))
* **web:** read feature flags from a registry and DAYBOOK_FLAGS ([09ab60d](https://github.com/bryznb7/Journal/commit/09ab60d366045cee309be92fb603a2f73693289f))
* **web:** show an outage notice on the landing page from DAYBOOK_NOTICE ([a5acd02](https://github.com/bryznb7/Journal/commit/a5acd0232850140ea363ae2b935a6a59d313b9e9))


### Bug Fixes

* **sdlc:** keep releases from before the deploy log out of lead time ([25cc7db](https://github.com/bryznb7/Journal/commit/25cc7db398aa3a44efe681c0fd4003c4291ff540))
* **web:** draw the N mark on the offline page too ([002ff1c](https://github.com/bryznb7/Journal/commit/002ff1c2bda0d19e4e80c51cf49975431ead9bd4))
* **web:** list DAYBOOK_FLAGS in the env example ([c76058d](https://github.com/bryznb7/Journal/commit/c76058d2da7af0065ac227362fc5902e42f617b7))
* **web:** one Nowment mark, the N with a dot, everywhere ([62f81b8](https://github.com/bryznb7/Journal/commit/62f81b831af69b6a8c6ec4761175658025eed75f))
* **web:** one Nowment mark, the N with a dot, everywhere ([9f38f02](https://github.com/bryznb7/Journal/commit/9f38f02ef4a1e4a4ace83c2831a6c646ff46122f))
* **web:** redirect a lost session once and keep a theme saved before a reload ([b744975](https://github.com/bryznb7/Journal/commit/b7449752885a2a30cab726eccf00b69088effe0c))
* **web:** redirect a lost session once and keep a theme saved before a reload ([c97c19c](https://github.com/bryznb7/Journal/commit/c97c19c582e3a777ec0eb9d0de6aae4cf5e56c81)), refs [#126](https://github.com/bryznb7/Journal/issues/126) [#127](https://github.com/bryznb7/Journal/issues/127)
