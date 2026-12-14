"""
Chetak AI — Scikit-learn Feature Preprocessing Pipeline
=======================================================
Converts raw scientific prompts into dense L2-normalized numeric vectors via:
  TF-IDF (unigrams + bigrams, sublinear TF) -> TruncatedSVD -> Normalizer
"""

from __future__ import annotations

from pathlib import Path
from typing import Dict, List, Tuple
import joblib
import numpy as np
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import LabelEncoder, Normalizer


class ScientificTextPreprocessor:
    def __init__(self, max_features: int = 12000, svd_dim: int = 256, random_state: int = 42) -> None:
        self.max_features = max_features
        self.svd_dim = svd_dim
        self.random_state = random_state

        self.feature_pipeline = Pipeline([
            (
                "tfidf",
                TfidfVectorizer(
                    max_features=max_features,
                    ngram_range=(1, 2),
                    sublinear_tf=True,
                    strip_accents="unicode",
                    lowercase=True,
                    min_df=2,
                ),
            ),
            ("svd", TruncatedSVD(n_components=svd_dim, random_state=random_state)),
            ("norm", Normalizer(copy=False)),
        ])
        self.domain_encoder = LabelEncoder()
        self.task_encoder = LabelEncoder()
        self.is_fitted = False

    def fit_transform(
        self, texts: List[str], domains: List[str], tasks: List[str]
    ) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
        X = self.feature_pipeline.fit_transform(texts).astype(np.float32)
        y_domain = self.domain_encoder.fit_transform(domains).astype(np.int64)
        y_task = self.task_encoder.fit_transform(tasks).astype(np.int64)
        self.is_fitted = True
        return X, y_domain, y_task

    def transform_texts(self, texts: List[str]) -> np.ndarray:
        if not self.is_fitted:
            raise RuntimeError("Preprocessor must be fitted before transform_texts().")
        return self.feature_pipeline.transform(texts).astype(np.float32)

    def transform_labels(self, domains: List[str], tasks: List[str]) -> Tuple[np.ndarray, np.ndarray]:
        y_domain = self.domain_encoder.transform(domains).astype(np.int64)
        y_task = self.task_encoder.transform(tasks).astype(np.int64)
        return y_domain, y_task

    @property
    def output_dim(self) -> int:
        svd = self.feature_pipeline.named_steps["svd"]
        return int(svd.components_.shape[0])

    @property
    def domain_classes(self) -> List[str]:
        return [str(c) for c in self.domain_encoder.classes_]

    @property
    def task_classes(self) -> List[str]:
        return [str(c) for c in self.task_encoder.classes_]

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        joblib.dump(self, path)

    @staticmethod
    def load(path: Path) -> "ScientificTextPreprocessor":
        obj = joblib.load(path)
        if not isinstance(obj, ScientificTextPreprocessor):
            raise TypeError("Loaded artifact is not a ScientificTextPreprocessor.")
        return obj
