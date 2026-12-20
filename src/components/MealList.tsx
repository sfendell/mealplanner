import React from "react";
import { toTitleCase } from "../utils/format";
import { SHEET_EDIT_URL } from "../config";
import type { Meal } from "../types";

function MealList({
  mealsMap,
  onRefresh,
}: {
  mealsMap: Map<string, Meal>;
  onRefresh: () => void;
}) {
  const meals = Array.from(mealsMap.values());

  return (
    <div>
      <div className="section-head">
        <h2>My Meals</h2>
        <div className="section-actions">
          <a
            className="btn btn-secondary btn-sm"
            href={SHEET_EDIT_URL}
            target="_blank"
            rel="noreferrer"
          >
            Edit in Google Sheets
          </a>
          <button className="btn btn-primary btn-sm" onClick={onRefresh}>
            Refresh
          </button>
        </div>
      </div>

      {meals.length === 0 ? (
        <div className="empty-state">
          <h3>No meals yet</h3>
          <p>
            Add rows in the{" "}
            <a href={SHEET_EDIT_URL} target="_blank" rel="noreferrer">
              Google Sheet
            </a>
            , then hit Refresh.
          </p>
        </div>
      ) : (
        <div className="meals-grid">
          {meals.map((meal) => (
            <div key={meal.id} className="meal-card">
              <div className="meal-title">{toTitleCase(meal.title)}</div>
              <div>
                {meal.ingredients.map((ingredient, index) => (
                  <div key={index} className="ingredient">
                    {ingredient.quantity && (
                      <span className="ingredient-quantity">
                        {ingredient.quantity}
                      </span>
                    )}
                    <span>{toTitleCase(ingredient.name)}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default MealList;
