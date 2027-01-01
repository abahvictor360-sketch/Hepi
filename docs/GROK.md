# Using Grok with Hepi

Grok is xAI's AI model. (Groq, spelled with a q, is a different company that runs other models very fast. Hepi supports both.)

## Online, with an xAI key (works now)

1. Create a key at console.x.ai. It starts with `xai-`.
2. In Hepi settings, under **Getting started**, choose **Other AI service** and paste the key. Hepi recognises it as an xAI key and selects **xAI Grok**, with its address and the model `grok-4-latest` (always the newest stable Grok) filled in.
3. Press **Test connection**. **Find models** lists every Grok model your key can use.

Grok can see screenshots, so Guide me can read charts with it. xAI charges per use.

## Offline, on your own machine

xAI has published the weights of some older Grok models, but they are far too big for a laptop or tablet:

| Model | Size | What it needs |
|---|---|---|
| Grok 2 (`xai-org/grok-2` on Hugging Face) | About 500 GB | A server with 8 GPUs of more than 40 GB each (8 × A100 or H100 class), served with SGLang. Grok 2 Community License. The model card now marks it deprecated. |
| Grok 1 (`xai-org/grok-1`) | 314 billion parameters | A similar multi-GPU server. Apache 2.0 license. |

If you have (or rent) such a server:

1. Download the weights and start them with SGLang as the model card describes. SGLang serves an OpenAI-compatible address, for example `http://your-server:30000/v1`.
2. In Hepi settings choose **Other AI service → Other (any OpenAI-compatible service)**, enter that address, and press **Find models**.

On a normal computer, use one of the **free offline models** in Hepi settings instead (for example Qwen3 8B). They install with one click and work without internet.
