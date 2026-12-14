"""
Chetak AI — Modular PyTorch Multi-Layer Perceptron (MLP) Architecture
=====================================================================
Dual-head scientific intelligence network operating alongside Chetak's LLMs:
  - Input Layer -> Linear(input_dim, 256) -> BatchNorm -> ReLU -> Dropout
  - Hidden 2    -> Linear(256, 128)       -> BatchNorm -> ReLU -> Dropout
  - Hidden 3    -> Linear(128, 64)        -> BatchNorm -> ReLU -> Dropout
  - Output Heads:
      * domain_head: Scientific domain classification (14 domains)
      * task_head  : Scientific task/intent classification (12 task types)

Note: 256 -> 128 -> 64 are configurable initial experimental dimensions.
"""

from __future__ import annotations

from typing import Dict, Tuple
import torch
import torch.nn as nn


class ChetakScientificMLP(nn.Module):
    def __init__(
        self,
        input_dim: int,
        num_domains: int,
        num_tasks: int,
        hidden_dims: Tuple[int, int, int] = (256, 128, 64),
        dropouts: Tuple[float, float, float] = (0.25, 0.20, 0.15),
    ) -> None:
        super().__init__()
        h1, h2, h3 = hidden_dims
        d1, d2, d3 = dropouts

        self.input_dim = input_dim
        self.num_domains = num_domains
        self.num_tasks = num_tasks
        self.hidden_dims = hidden_dims
        self.dropouts = dropouts

        self.encoder = nn.Sequential(
            nn.Linear(input_dim, h1),
            nn.BatchNorm1d(h1),
            nn.ReLU(inplace=True),
            nn.Dropout(p=d1),

            nn.Linear(h1, h2),
            nn.BatchNorm1d(h2),
            nn.ReLU(inplace=True),
            nn.Dropout(p=d2),

            nn.Linear(h2, h3),
            nn.BatchNorm1d(h3),
            nn.ReLU(inplace=True),
            nn.Dropout(p=d3),
        )

        self.domain_head = nn.Linear(h3, num_domains)
        self.task_head = nn.Linear(h3, num_tasks)

    def forward(self, x: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
        latent = self.encoder(x)
        return self.domain_head(latent), self.task_head(latent)

    def parameter_summary(self) -> Dict[str, int]:
        total = sum(p.numel() for p in self.parameters())
        trainable = sum(p.numel() for p in self.parameters() if p.requires_grad)
        return {"total_parameters": total, "trainable_parameters": trainable}
