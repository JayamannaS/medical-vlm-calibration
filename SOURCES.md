# Sources

List every dataset and outside source here: its name, where you got it (a
link), and its license. Your agent should add to this as you go.

| Data | Where it came from | License |
| --- | --- | --- |
| `app/calibrationData.json` — Published aggregate calibration tables (Tables 6, 10–13, 15, 17, 18) for 8 vision-LLMs across VQA-RAD, SLAKE-EN, and VQA-Med-2019 (2,012 medical imaging questions) | Byun, J. Y., Park, Y.-J., Corbeil, J.-P., & Ben Abacha, A. (2026). *Overconfidence and Calibration in Medical VQA: Empirical Findings and Hallucination-Aware Mitigation* (COLM 2026 accepted, arXiv:2604.02543v2). [https://arxiv.org/abs/2604.02543](https://arxiv.org/abs/2604.02543) | arXiv perpetual non-exclusive distribution license (`http://arxiv.org/licenses/nonexclusive-distrib/1.0/`) |
| Worked 8-prediction example (InternVL3-8B on VQA-RAD open-ended verbalized confidence) in `app/calibrationData.json` | Project page for Byun et al. (2026): [https://jiyoungbyun.github.io/vlm-hac/](https://jiyoungbyun.github.io/vlm-hac/) | Published academic companion page (cited with attribution) |
| Companion code repository (`medvlm`, referenced for methodology only) | [https://github.com/JiyoungByun/medvlm](https://github.com/JiyoungByun/medvlm) | MIT License |
| Underlying medical VQA benchmark: **VQA-RAD** (cited in paper, locked test set: 203 images, 451 QA) | [https://huggingface.co/datasets/flaviagiammarino/vqa-rad](https://huggingface.co/datasets/flaviagiammarino/vqa-rad) | CC0 1.0 Universal (Public Domain Dedication) |
| Underlying medical VQA benchmark: **SLAKE-EN** (cited in paper, 96 images, 1,061 QA) | [https://huggingface.co/datasets/BoKelvin/SLAKE](https://huggingface.co/datasets/BoKelvin/SLAKE) | Research benchmark (cited via Byun et al., 2026) |
| Underlying medical VQA benchmark: **VQA-Med-2019** (cited in paper, 500 images, 500 QA) | [https://github.com/abachaa/VQA-Med-2019](https://github.com/abachaa/VQA-Med-2019) | Research benchmark (cited via Byun et al., 2026) |
