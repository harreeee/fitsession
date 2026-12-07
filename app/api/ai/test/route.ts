import { generateAiText, getAiProviderStatus } from "@/lib/aiProvider";
import { aiRouteError, requireAiManager } from "@/lib/clientAiReview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { role } = await requireAiManager(request);
    if (role !== "admin") throw new Error("AUTH:Only admins can run the AI health check.");
  } catch (error) {
    return aiRouteError(error);
  }

  const status = getAiProviderStatus();

  try {
    const result = await generateAiText({
      system: "You are a connectivity health check.",
      prompt: "Reply with exactly this sentence: FXA AI connection is working.",
      maxTokens: 80,
    });

    return Response.json({
      success: true,
      message: result.text,
      provider: result.provider,
      model: result.model,
      configured: status,
    });
  } catch (error) {
    return Response.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Unknown AI provider error.",
        configured: status,
      },
      { status: 500 },
    );
  }
}
