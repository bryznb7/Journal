# Changelog

## [1.1.2](https://github.com/bryznb7/Journal/compare/v1.1.1...v1.1.2) (2026-12-31)


### Bug Fixes

* keep the cursor where you moved it when a thought finishes saving ([4fecffa](https://github.com/bryznb7/Journal/commit/4fecffaeb88199ba41a551390be6fd2195d92ae8))
* keep the cursor where you moved it when a thought finishes saving ([d7f4693](https://github.com/bryznb7/Journal/commit/d7f4693815c8a6366e5a336e46d2e5049249da32)), refs [#207](https://github.com/bryznb7/Journal/issues/207)

## [1.1.1](https://github.com/bryznb7/Journal/compare/v1.1.0...v1.1.1) (2026-12-30)


### Bug Fixes

* keep the duplicate warning and check the account for unsent changes ([c193113](https://github.com/bryznb7/Journal/commit/c19311332dd6a965fe0ed9ee7976229e330bf558)), refs [#196](https://github.com/bryznb7/Journal/issues/196)
* show, copy, save or discard unsent changes to a deleted thought ([a1b6ce9](https://github.com/bryznb7/Journal/commit/a1b6ce9c9a1e080dd86df23ef00b99288987a05b))
* show, copy, save or discard unsent changes to a deleted thought ([096722a](https://github.com/bryznb7/Journal/commit/096722a08c2b64fa3a47036cc712fe1edcd0b3aa)), refs [#196](https://github.com/bryznb7/Journal/issues/196)

## [1.1.0](https://github.com/bryznb7/Journal/compare/v1.0.3...v1.1.0) (2026-12-30)


### Features

* **api:** let the storage counter pause under its new setting name ([0505e9b](https://github.com/bryznb7/Journal/commit/0505e9b133de2800507ebe9c7f0e45901f868ab3)), refs [#191](https://github.com/bryznb7/Journal/issues/191)
* carry sign-in, drafts and open tabs over to the Nowment names ([77d7a30](https://github.com/bryznb7/Journal/commit/77d7a303c093a13745c09a0ae15e02250b16ecc1)), refs [#191](https://github.com/bryznb7/Journal/issues/191)
* **deploy:** settings and images use the Nowment names ([fc9f449](https://github.com/bryznb7/Journal/commit/fc9f4490ffc49292126d3acd5a94f372f755e27c)), refs [#192](https://github.com/bryznb7/Journal/issues/192)
* keep sign-ins and drafts through the rename to nowment ([eeebbb4](https://github.com/bryznb7/Journal/commit/eeebbb4a758370f12fd541a9cf40d50dd6ac3c08))
* name the settings and images nowment, and still read the old names ([d9d935e](https://github.com/bryznb7/Journal/commit/d9d935ef03efb7350e93a9700d92451fe917fd3b))
* **ops:** add the script that moves the PC's data to the Nowment names ([5f6861c](https://github.com/bryznb7/Journal/commit/5f6861c004de67a520fa65134f9ecf810d6af7b1)), refs [#193](https://github.com/bryznb7/Journal/issues/193)
* **ops:** move the PC stack and its data to the nowment names ([c7d802d](https://github.com/bryznb7/Journal/commit/c7d802d77fbc28ced9e72c83537b2bb8c8de3828))
* **ops:** name server dumps nowment and prune both names ([2fa7dca](https://github.com/bryznb7/Journal/commit/2fa7dca6f229b46920b68432c1ca207881367bf1)), refs [#193](https://github.com/bryznb7/Journal/issues/193)
* **ops:** name the PC stack, its volumes, database and user nowment ([823d8e7](https://github.com/bryznb7/Journal/commit/823d8e715ed9bb9e5953f8d083c39a8cd424c5fd)), refs [#193](https://github.com/bryznb7/Journal/issues/193)


### Bug Fixes

* **api:** lock the account before a settings save moves content_rev ([b1121cf](https://github.com/bryznb7/Journal/commit/b1121cfc64203578eaca750fc7eb17de2054b14f)), refs [#185](https://github.com/bryznb7/Journal/issues/185)
* **api:** move content_rev when a backed-up setting changes ([26acf52](https://github.com/bryznb7/Journal/commit/26acf5278937d7806fc8b52e4195be0fe7511f0b)), refs [#185](https://github.com/bryznb7/Journal/issues/185)
* **api:** move the backup ETag when a backed-up setting changes ([2c1d5c7](https://github.com/bryznb7/Journal/commit/2c1d5c722c5ca5f0ebcfb4819168fd7e306127ef))
* **api:** name the backup format in the backup ETag ([1407b50](https://github.com/bryznb7/Journal/commit/1407b5073e7bba7aef50f94f3ab33efbe9121729))
* **api:** name the backup format in the backup ETag ([b1b2cec](https://github.com/bryznb7/Journal/commit/b1b2cecc9e3c62b5f7ab4682f7cbe1d76d09d961))
* **deploy:** default sender is nowment@localhost, and guides cover v1.0.3 ([9e520fb](https://github.com/bryznb7/Journal/commit/9e520fbbdef5a0da8a2637775da5738153d8beed)), refs [#192](https://github.com/bryznb7/Journal/issues/192)
* **deploy:** narrow the restart claim and split its test after review ([d370caa](https://github.com/bryznb7/Journal/commit/d370caa86eb69dd5922d0faad1b36fb7acc05d65)), refs [#180](https://github.com/bryznb7/Journal/issues/180)
* **deploy:** start the PC stack again after Docker Desktop or the PC restarts ([4ad47e4](https://github.com/bryznb7/Journal/commit/4ad47e4de65d01c712f7462ff4cf437feb0819e6))
* **deploy:** start the PC stack again after Docker Desktop or the PC restarts ([be2e37e](https://github.com/bryznb7/Journal/commit/be2e37e62784d84576d53cb07a5a7ba0c6db17a0)), refs [#180](https://github.com/bryznb7/Journal/issues/180)
* **ops:** keep every settings line in the data move, and name the way on ([71db5c6](https://github.com/bryznb7/Journal/commit/71db5c6525f5545778bb2f30b6887ab54c315a7e)), refs [#193](https://github.com/bryznb7/Journal/issues/193)
* **ops:** name the backup script when its store is not set up ([2cd307b](https://github.com/bryznb7/Journal/commit/2cd307b8423fadf8e85d5755082ed3e7b6f3948f)), refs [#193](https://github.com/bryznb7/Journal/issues/193)
* **web:** finish a sign-out made in a tab from before the rename ([01d3f55](https://github.com/bryznb7/Journal/commit/01d3f5506c745db0dcf4754f9d5cefa4e7f62bd6)), refs [#191](https://github.com/bryznb7/Journal/issues/191)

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
